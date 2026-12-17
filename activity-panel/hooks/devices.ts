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
