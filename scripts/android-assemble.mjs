#!/usr/bin/env node
/**
 * Builds the DengiTree Android APK/AAB with a JDK that Gradle can resolve
 * (avoids spaces in "Android Studio.app" javaHome paths).
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const mode = process.argv[2] === 'release-bundle' ? 'release-bundle' : 'debug'
const home = homedir()
const candidates = [
  join(home, 'Library/Java/JavaVirtualMachines/ms-21.0.12.1/Contents/Home'),
  join(home, 'Library/Java/JavaVirtualMachines/ms-21.0.12/Contents/Home'),
  join(home, 'Library/Java/JavaVirtualMachines/ms-21.0.11/Contents/Home'),
  process.env.JAVA_HOME,
].filter(Boolean)

const javaHome = candidates.find((dir) => existsSync(join(dir, 'bin/java')))
if (!javaHome) {
  console.error(
    'No usable JDK found. Install Microsoft OpenJDK 21 or set JAVA_HOME to a path without spaces.',
  )
  process.exit(1)
}

const androidHome = process.env.ANDROID_HOME || join(home, 'Library/Android/sdk')
const gradleHome = process.env.GRADLE_USER_HOME || join(home, '.dengitree-build/gradle-home')
mkdirSync(gradleHome, { recursive: true })

const env = {
  ...process.env,
  JAVA_HOME: javaHome,
  ANDROID_HOME: androidHome,
  ANDROID_SDK_ROOT: androidHome,
  GRADLE_USER_HOME: gradleHome,
  PATH: `${join(javaHome, 'bin')}:${process.env.PATH || ''}`,
}

const task = mode === 'release-bundle' ? 'bundleRelease' : 'assembleDebug'
const result = spawnSync('./gradlew', [task, '--no-daemon'], {
  cwd: join(process.cwd(), 'android'),
  env,
  stdio: 'inherit',
})

if (result.status !== 0) {
  process.exit(result.status ?? 1)
}

mkdirSync(join(process.cwd(), 'releases'), { recursive: true })

if (mode === 'debug') {
  const debugDir = join(process.cwd(), 'android/app/build/outputs/apk/debug')
  const apk = readdirSync(debugDir).find((name) => name.endsWith('.apk'))
  if (!apk) {
    console.error('Debug APK not found after assembleDebug.')
    process.exit(1)
  }
  const dest = join(process.cwd(), 'releases/DengiTree-debug.apk')
  copyFileSync(join(debugDir, apk), dest)
  console.log(`\nAPK ready: ${dest}`)
} else {
  const bundleDir = join(process.cwd(), 'android/app/build/outputs/bundle/release')
  const aab = existsSync(bundleDir)
    ? readdirSync(bundleDir).find((name) => name.endsWith('.aab'))
    : null
  if (!aab) {
    console.error(
      'Release AAB not found. Configure android/keystore.properties for a signed release build.',
    )
    process.exit(1)
  }
  const dest = join(process.cwd(), 'releases/DengiTree-release.aab')
  copyFileSync(join(bundleDir, aab), dest)
  console.log(`\nAAB ready: ${dest}`)
}
