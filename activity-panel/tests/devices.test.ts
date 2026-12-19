import { expect, test } from 'claude-code/testing'

import { adbCandidates, adbLabel, adbTargets, adbUse, agoText, applyList, devicesSummary, takeLists } from '../hooks/devices'

test('adbUse: adb commands and paths, not words that only contain adb', () => {
  expect(adbUse('Bash', { command: 'adb devices -l' })).toBe('')
  expect(adbUse('PowerShell', { command: '& "C:\\Sdk\\platform-tools\\adb.exe" -s TV shell input keyevent 3' })).toBe('C:\\Sdk\\platform-tools\\adb.exe')
  expect(adbUse('PowerShell', { command: '& "$env:LOCALAPPDATA\\Android\\Sdk\\platform-tools\\adb.exe" connect 192.168.1.31' })).toBe('')
  expect(adbUse('Bash', { command: 'cd app && adb install out.apk' })).toBe('')
  expect(adbUse('PowerShell', { command: '~/.claude/scripts/phone-connect.ps1' })).toBe('')
  expect(adbUse('mcp__android__adb_shell', {})).toBe('')
  expect(adbUse('Bash', { command: 'grep -r readback src' })).toBeUndefined()
  expect(adbUse('Bash', { command: 'git log' })).toBeUndefined()
  expect(adbUse('Read', { file_path: 'adb.md' })).toBeUndefined()
  // Scripts and builds that run adb: a serial, an adb-named helper or option, ANDROID_SERIAL.
  expect(adbUse('Bash', { command: 'cd "D:/TV"; QA_DEVICE=emulator-5558 bash tools/qa/walk.sh d18c > out.txt' })).toBe('')
  expect(adbUse('Bash', { command: 'dotnet build -t:Install "-p:AdbTarget=-s emulator-5554"' })).toBe('')
  expect(adbUse('Bash', { command: 'source ui.sh; adbs shell input tap 10 10' })).toBe('')
  expect(adbUse('Bash', { command: 'ANDROID_SERIAL=R5CT1 ./run.sh' })).toBe('')
  expect(adbUse('Bash', { command: 'npm test -- --grep emulator' })).toBeUndefined()
})

test('adbCandidates: the named path, the PATH, then the SDK folders', () => {
  const c = adbCandidates('', { localAppData: 'C:/Users/x/AppData/Local' })
  expect(c[0]).toBe('adb')
  expect(c).toContain('C:/Users/x/AppData/Local/Android/Sdk/platform-tools/adb.exe')
  expect(adbCandidates('D:/adb.exe', {})[0]).toBe('D:/adb.exe')
})

test('takeLists: length-prefixed lists, an unfinished one kept for the next piece', () => {
  const a = 'R5CT1\tdevice\n'
  const b = 'R5CT1\toffline\n'
  const hex = (s: string) => s.length.toString(16).padStart(4, '0')
  const whole = `${hex(a)}${a}${hex(b)}${b}`
  const first = takeLists(whole.slice(0, 20))
  expect(first.lists).toEqual([a])
  const second = takeLists(first.rest + whole.slice(20))
  expect(second.lists).toEqual([b])
  expect(second.rest).toBe('')
  expect(takeLists('0000').lists).toEqual([''])
  // A stray line on stdout is skipped, not read as a length; the list after it is kept.
  expect(takeLists(`* daemon started successfully\n${hex(a)}${a}`).lists).toEqual([a])
  // Windows: \r\n written, \n counted; a piece may end between the two.
  const crlf = `${hex(a + b)}${(a + b).replace(/\n/g, '\r\n')}`
  const cut = takeLists(crlf.slice(0, crlf.length - 1))
  expect(cut.lists).toEqual([])
  expect(takeLists(cut.rest + '\n').lists).toEqual([a + b])
})

test('applyList: names, how connected, states, and dropped devices', () => {
  const t = 5000
  let d = applyList(
    [],
    [
      '192.168.1.20:5555      device product:husky model:Pixel_11 device:husky transport_id:3',
      'emulator-5554          device product:sdk_gphone64 model:sdk_gphone64_x86_64 device:emu64 transport_id:1',
      'emulator-5556          device product:sdk_google_atv64_amati_x86_64 model:sdk_google_atv64 device:emu64xa',
      'R5CT1                  unauthorized usb:1-1 transport_id:4',
      'adb-1A2B-xyz._adb-tls-connect._tcp authorizing transport_id:5',
    ].join('\n'),
    t,
  )
  expect(d.map(x => [x.name, x.how, x.state])).toEqual([
    ['Pixel 11', 'Wi-Fi', 'on'],
    ['Emulator 5554', 'Emulator', 'on'],
    ['TV emulator 5556', 'Emulator', 'on'],
    ['R5CT1', 'USB', 'ask'],
  ])
  // Allowed on the device: it gets its model name. The phone drops off Wi-Fi.
  d = applyList(d, 'R5CT1 device usb:1-1 product:x model:SHIELD_Android_TV device:y\nemulator-5554 device\nemulator-5556 device', t + 1)
  d = d.filter(x => x.serial !== 'emulator-5556')
  expect(d.map(x => [x.name, x.state])).toEqual([
    ['SHIELD Android TV', 'on'],
    ['Emulator 5554', 'on'],
    ['Pixel 11', 'gone'],
  ])
  expect(d[2]!.goneAt).toBe(t + 1)
  // A passing state keeps the last one; an empty list drops the rest, keeping the first drop's time.
  d = applyList(d, 'R5CT1 connecting', t + 2)
  expect(d.find(x => x.serial === 'R5CT1')!.state).toBe('on')
  d = applyList(d, '', t + 3)
  expect(d.every(x => x.state === 'gone')).toBe(true)
  expect(d.find(x => x.name === 'Pixel 11')!.goneAt).toBe(t + 1)
})

test('devicesSummary: the count in gray, or "needs you" alone', () => {
  const dev = (state: 'on' | 'ask' | 'dead' | 'gone') => ({ serial: state, name: state, how: 'USB', state })
  expect(devicesSummary([dev('on'), dev('on')])).toEqual({ text: '2 connected', isAlert: false })
  expect(devicesSummary([dev('on'), dev('gone')])).toEqual({ text: '1 connected · 1 dropped', isAlert: false })
  expect(devicesSummary([dev('gone')])).toEqual({ text: '1 dropped', isAlert: false })
  expect(devicesSummary([dev('on'), dev('ask'), dev('dead')])).toEqual({ text: '2 need you', isAlert: true })
  expect(devicesSummary([dev('ask')]).text).toBe('1 needs you')
})

test('adbTargets: named devices, adb connect, or the only one; never a guess', () => {
  const dev = (serial: string, how: string, state: 'on' | 'ask' | 'gone' = 'on') => ({ serial, name: serial, how, state })
  const two = [dev('192.168.1.20:5555', 'Wi-Fi'), dev('emulator-5554', 'Emulator')]
  expect(adbTargets('adb -s emulator-5554 install a.apk', two)).toEqual(['emulator-5554'])
  expect(adbTargets('adb -s A shell ls; adb -s "B" pull x', two)).toEqual(['A', 'B'])
  expect(adbTargets('$env:ANDROID_SERIAL="192.168.1.20:5555"; adb shell ls', two)).toEqual(['192.168.1.20:5555'])
  expect(adbTargets('adb connect 192.168.1.31', two)).toEqual(['192.168.1.31:5555'])
  expect(adbTargets('adb shell ls', two)).toEqual([])
  expect(adbTargets('adb -e shell ls', two)).toEqual(['emulator-5554'])
  expect(adbTargets('adb shell ls', [dev('R5CT1', 'USB'), dev('X', 'USB', 'gone')])).toEqual(['R5CT1'])
  // -s after the subcommand is the subcommand's own (a log tag), not a device.
  const one = [dev('R5CT1', 'USB')]
  expect(adbTargets('adb logcat -s ReactNativeJS', one)).toEqual(['R5CT1'])
  expect(adbTargets('adb -s R5CT1 logcat -s ReactNativeJS', two)).toEqual(['R5CT1'])
  expect(adbTargets('& "C:\\Sdk\\adb.exe" -s emulator-5554 install a.apk', two)).toEqual(['emulator-5554'])
  expect(adbTargets('adb -d install a.apk', [...two, dev('R5CT1', 'USB')])).toEqual(['R5CT1'])
  // A serial a script or build is given, written anywhere in the command.
  expect(adbTargets('QA_DEVICE=emulator-5558 bash tools/qa/walk.sh d18c', two)).toEqual(['emulator-5558'])
  expect(adbTargets('dotnet build "-p:AdbTarget=-s 192.168.1.20:5555"', two)).toEqual(['192.168.1.20:5555'])
  expect(adbTargets('cd "$TEMP/qa-emulator-5554"; ls', two)).toEqual(['emulator-5554'])
  expect(adbTargets('echo R5CT12', [dev('R5CT1', 'USB'), dev('Z', 'USB')])).toEqual([])
})

test('adbLabel: the adb call without its path or device choice, or the script', () => {
  expect(adbLabel('& "C:\\Sdk\\platform-tools\\adb.exe" -s 192.168.1.31:5555 shell screencap -p /sdcard/s.png')).toBe('adb shell screencap -p /sdcard/s.png')
  expect(adbLabel('cd app && adb -d install -r out.apk && echo ok')).toBe('adb install -r out.apk')
  expect(adbLabel('~/.claude/scripts/phone-connect.ps1')).toBe('phone-connect.ps1')
  expect(adbLabel('cd "D:/TV"; export X=1; QA_DEVICE=emulator-5558 bash tools/qa/walk.sh d18c > o.txt')).toBe('walk.sh')
  expect(adbLabel('cd "D:/TV/src"; export MSYS_NO_PATHCONV=1; dotnet build -f net11.0-android "-p:AdbTarget=-s emulator-5554" | grep x')).toBe('dotnet build')
})

test('agoText: no seconds', () => {
  expect(agoText(40_000)).toBe('just now')
  expect(agoText(125_000)).toBe('2m ago')
  expect(agoText(2 * 3600_000)).toBe('2h ago')
})
