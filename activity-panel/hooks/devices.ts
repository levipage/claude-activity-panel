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
    const len = parseInt(buf.slice(at, at + 4), 16)
    if (Number.isNaN(len)) return { lists, rest: '' }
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

// The devices one command works on: `-s <serial>` (each adb call in it), ANDROID_SERIAL
// set in it, the address `adb connect` names (port 5555 when none), or, with no device
// named, the only device connected (-d the only USB one, -e the only emulator). None
// when it can't tell: never a guess between several.
export const adbTargets = (cmd: string, devices: Device[]): string[] => {
  const named = new Set<string>()
  for (const m of cmd.matchAll(/(?:^|\s)-s\s+["']?([^\s"';|&]+)/g)) named.add(m[1]!)
  for (const m of cmd.matchAll(/ANDROID_SERIAL\s*=\s*["']?([^\s"';|&]+)/g)) named.add(m[1]!)
  for (const m of cmd.matchAll(/\badb(?:\.exe)?["']?\s+connect\s+["']?([^\s"';|&]+)/gi)) named.add(m[1]!.includes(':') ? m[1]! : `${m[1]}:5555`)
  if (named.size) return [...named]
  const on = devices.filter(d => d.state === 'on' || d.state === 'ask')
  const only = (list: Device[]) => (list.length === 1 ? [list[0]!.serial] : [])
  if (/\badb(?:\.exe)?["']?\s+-d\b/i.test(cmd)) return only(on.filter(d => d.how === 'USB'))
  if (/\badb(?:\.exe)?["']?\s+-e\b/i.test(cmd)) return only(on.filter(d => d.how === 'Emulator'))

  return only(on)
}

// What a command did to a device, as its row's second line: the adb call with its path
// and device choice left out ("adb install app-debug.apk"), or the script that ran adb.
export const adbLabel = (cmd: string): string => {
  const m = cmd.match(/(?:[A-Za-z]:)?[^\s"'|;&]*?\badb(?:\.exe)?["']?((?:\s+[^|;&\n]*)?)/i)
  if (m) {
    const rest = (m[1] ?? '').replace(/(^|\s)-s\s+\S+/g, ' ').replace(/(^|\s)-[de](?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim()
    return rest ? `adb ${rest}` : 'adb'
  }
  const script = cmd.match(/[^\s"'\\/]+\.(?:ps1|sh|js|py|bat|cmd)\b/i)

  return script ? script[0] : cmd.trim().split('\n')[0]!
}

// How long ago, in the largest whole unit: "just now", "2m ago", "1h ago". No seconds:
// outside a running task the panel redraws once a minute, so "40s ago" would go stale.
export const agoText = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))

  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86_400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86_400)}d ago`
}
