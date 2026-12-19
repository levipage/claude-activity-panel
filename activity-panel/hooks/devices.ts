// Devices: what adb sees on this computer (phones, TVs, emulators), for the Devices
// section. Read from `adb track-devices -l`, which writes the whole list each time it
// changes, so nothing polls. The panel starts it only once this chat has used adb.

import type { Device, DeviceState } from '../types'

// The state words and their meaning. Kept short: the shared Status column widens for the
// longest word shown.
export const DEVICE_WORD: Record<DeviceState, string> = { on: 'Connected', ask: 'Tap Allow', dead: 'Offline', gone: 'Dropped' }

// A command or tool call that uses adb: a word "adb" (adb, adb.exe, a path to it), or the
// phone-connect script that runs it. Returns the adb path it names, '' when it names none,
// undefined when it isn't adb at all.
export const adbUse = (tool: string, input: Record<string, unknown> | undefined): string | undefined => {
  if (/(^|_)adb(_|$)/i.test(tool)) return ''
  const cmd = typeof input?.command === 'string' ? input.command : ''
  if (!cmd) return undefined
  const path = cmd.match(/["']?((?:[A-Za-z]:)?[^\s"'|;&]*[\\/]adb(?:\.exe)?)["']?(?=\s|$)/i)
  if (path && !path[1]!.includes('$')) return path[1]!
  if (/(^|[\s"'(&|;\\/])adb(\.exe)?(?=[\s"')]|$)/i.test(cmd) || /phone-connect/i.test(cmd)) return ''
  // Scripts and builds that run adb for the chat: a word starting with adb (an `adbs`
  // helper, `-p:AdbTarget=`), ANDROID_SERIAL, or a device's serial (`emulator-5558`).
  if (/\badb\w*/i.test(cmd) || /\bANDROID_SERIAL\b/.test(cmd) || /\bemulator-\d+\b/.test(cmd)) return ''

  return undefined
}

// Where adb usually lives when it isn't on the PATH: the Android SDK's platform-tools.
export const adbCandidates = (hint: string, env: { home?: string; localAppData?: string; androidHome?: string; sdkRoot?: string }): string[] => {
  const sdk = [env.androidHome, env.sdkRoot, env.localAppData && `${env.localAppData}/Android/Sdk`, env.home && `${env.home}/Library/Android/sdk`, env.home && `${env.home}/Android/Sdk`]
  const tools = sdk.filter((d): d is string => !!d).flatMap(d => [`${d}/platform-tools/adb.exe`, `${d}/platform-tools/adb`])

  return [...new Set([hint, 'adb', ...tools].filter(Boolean))]
}

// track-devices writes each list as four hex digits (its length) and then the list.
// Returns the complete lists in `buf` and what's left of an unfinished one. On Windows adb
// writes its line ends as \r\n but counts them as \n, so they're read as \n.
export const takeLists = (text: string): { lists: string[]; rest: string } => {
  // A \r at the end may be half of a \r\n: kept for the next piece.
  const held = text.endsWith('\r') ? '\r' : ''
  const buf = text.slice(0, text.length - held.length).replace(/\r\n/g, '\n')
  const lists: string[] = []
  let at = 0
  while (buf.length - at >= 4) {
    const head = buf.slice(at, at + 4)
    // Not a length (a stray message on stdout): skip that line and read on.
    if (!/^[0-9a-f]{4}$/i.test(head)) {
      const nl = buf.indexOf('\n', at)
      if (nl < 0) return { lists, rest: '' }
      at = nl + 1
      continue
    }
    const len = parseInt(head, 16)
    if (buf.length - at - 4 < len) break
    lists.push(buf.slice(at + 4, at + 4 + len))
    at += 4 + len
  }

  return { lists, rest: buf.slice(at) + held }
}

const stateOf = (word: string): DeviceState | undefined =>
  word === 'device' || word === 'recovery' || word === 'sideload' || word === 'rescue'
    ? 'on'
    : word === 'unauthorized' || word === 'no'
      ? 'ask'
      : word === 'offline'
        ? 'dead'
        : undefined

const howOf = (serial: string): string => (serial.startsWith('emulator-') ? 'Emulator' : serial.includes(':') || serial.includes('._adb') ? 'Wi-Fi' : 'USB')

const nameOf = (serial: string, model: string | undefined, product: string | undefined): string => {
  if (serial.startsWith('emulator-')) return `${/_atv|_tv/i.test(product ?? '') ? 'TV emulator' : 'Emulator'} ${serial.slice('emulator-'.length)}`
  if (model) return model.replace(/_/g, ' ')

  return serial.replace(/\._adb.*$/, '')
}

// One list (`adb devices -l` lines, or a track-devices list) folded into what was known:
// a device not listed any more is 'gone' (kept, with its time); one in a passing state
// (connecting, authorizing) keeps its last state, and isn't added until it settles.
export const applyList = (prev: Device[], list: string, t: number): Device[] => {
  const seen = new Map<string, Device>()
  for (const line of list.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/)
    const [serial, word] = parts
    if (!serial || !word || serial === 'List' || serial.startsWith('*')) continue
    const model = parts.find(p => p.startsWith('model:'))?.slice('model:'.length)
    const product = parts.find(p => p.startsWith('product:'))?.slice('product:'.length)
    const old = prev.find(d => d.serial === serial)
    const state = stateOf(word) ?? (old && old.state !== 'gone' ? old.state : undefined)
    if (!state) continue
    seen.set(serial, { serial, name: model || !old ? nameOf(serial, model, product) : old.name, how: howOf(serial), state })
  }
  const gone = prev
    .filter(d => !seen.has(d.serial))
    .map((d): Device => (d.state === 'gone' ? d : { ...d, state: 'gone', goneAt: t }))

  return [...seen.values(), ...gone]
}

// The section's summary: "1 needs you" alone while any device needs the person (a tap on
// the device, or it went offline), else the count, and how many dropped.
export const devicesSummary = (list: Device[]): { text: string; isAlert: boolean } => {
  const ask = list.filter(d => d.state === 'ask' || d.state === 'dead').length
  if (ask) return { text: `${ask} ${ask === 1 ? 'needs' : 'need'} you`, isAlert: true }
  const on = list.filter(d => d.state === 'on').length
  const gone = list.filter(d => d.state === 'gone').length

  return { text: [on ? `${on} connected` : '', gone ? `${gone} dropped` : ''].filter(Boolean).join(' · '), isAlert: false }
}

// The devices one command works on: `-s <serial>` given to adb itself (before its
// subcommand, so `logcat -s TAG` isn't one), ANDROID_SERIAL set in it, the address
// `adb connect` names (port 5555 when none), or, naming none, the only device connected
// (-d the only USB one, -e the only emulator). None when it can't tell: never a guess
// between several.
const hasWord = (text: string, word: string): boolean => {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    const before = text[at - 1] ?? ' '
    const after = text[at + word.length] ?? ' '
    if (!/[\w.:-]/.test(before) && !/[\w.:-]/.test(after)) return true
  }

  return false
}

export const adbTargets = (cmd: string, devices: Device[]): string[] => {
  const named = new Set<string>()
  let pick: 'any' | 'usb' | 'emulator' = 'any'
  for (const m of cmd.matchAll(/\badb(?:\.exe)?["']?(?=\s)([^;|&\n]*)/gi)) {
    const words = m[1]!.trim().split(/\s+/).map(w => w.replace(/^["']|["']$/g, ''))
    for (let i = 0; i < words.length && words[i]!.startsWith('-'); i++) {
      const w = words[i]!
      if (w === '-s' && words[i + 1]) named.add(words[++i]!)
      else if (w === '-t' || w === '-H' || w === '-P' || w === '-L') i++
      else if (w === '-d') pick = 'usb'
      else if (w === '-e') pick = 'emulator'
    }
    const rest = words.slice(words.findIndex(w => !w.startsWith('-')))
    if (rest[0] === 'connect' && rest[1]) named.add(rest[1].includes(':') ? rest[1] : `${rest[1]}:5555`)
  }
  for (const m of cmd.matchAll(/ANDROID_SERIAL\s*=\s*["']?([^\s"';|&]+)/g)) named.add(m[1]!)
  // A serial written anywhere, as scripts and builds take it (QA_DEVICE=emulator-5558,
  // -p:AdbTarget="-s R5CT…"): an emulator's, or one of the devices adb lists.
  for (const m of cmd.matchAll(/\bemulator-\d+\b/g)) named.add(m[0])
  for (const d of devices) if (d.serial.length >= 4 && hasWord(cmd, d.serial)) named.add(d.serial)
  if (named.size) return [...named]
  const on = devices.filter(d => (d.state === 'on' || d.state === 'ask') && (pick === 'any' || d.how === (pick === 'usb' ? 'USB' : 'Emulator')))

  return on.length === 1 ? [on[0]!.serial] : []
}

// What a command did to a device, as its row's second line: the adb call with its path
// and device choice left out ("adb install app-debug.apk"), or the script that ran adb.
export const adbLabel = (cmd: string): string => {
  const m = cmd.match(/(?:^|[\s"'(&|;\\/])adb(?:\.exe)?["']?((?:\s+[^|;&\n]*)?)(?=[\s"')|;&]|$)/i)
  if (m) {
    const rest = (m[1] ?? '').replace(/(^|\s)-s\s+\S+/g, ' ').replace(/(^|\s)-[de](?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim()
    return rest ? `adb ${rest}` : 'adb'
  }
  const script = cmd.match(/[^\s"'\\/]+\.(?:ps1|sh|js|py|bat|cmd)\b/i)
  if (script) return script[0]
  // Else the first step that isn't setup (cd, export, a NAME=value): "dotnet build".
  const step = cmd
    .split(/;|&&|\|\||\||\n/)
    .map(s => s.trim().replace(/^(?:[A-Za-z_]\w*=\S*\s+)+/, ''))
    .find(s => s && !/^(?:cd|export|set|Set-Location|\$env:)\b/i.test(s) && !/^[A-Za-z_]\w*=\S*$/.test(s))

  return (step ?? cmd.trim()).split(/\s+/).slice(0, 2).join(' ')
}

// How long ago, in the largest whole unit: "just now", "2m ago", "1h ago". No seconds:
// outside a running task the panel redraws once a minute, so "40s ago" would go stale.
export const agoText = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))

  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86_400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86_400)}d ago`
}
