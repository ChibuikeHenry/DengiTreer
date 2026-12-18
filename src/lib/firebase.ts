import { Capacitor } from '@capacitor/core'
import { initializeApp, getApp, getApps } from 'firebase/app'
import {
  getAuth,
  initializeAuth,
  indexedDBLocalPersistence,
  GoogleAuthProvider,
  type Auth,
} from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'
import { getFunctions } from 'firebase/functions'
import { getStorage } from 'firebase/storage'

const firebaseConfig = {
  apiKey: 'AIzaSyAxDe2Gm_SfRKrju5les_mYNkwgRrL3ihs',
  authDomain: 'dengitree.firebaseapp.com',
  projectId: 'dengitree',
  storageBucket: 'dengitree.firebasestorage.app',
  messagingSenderId: '337660527133',
  appId: '1:337660527133:web:08c6b941b8bc46455abcf4',
  measurementId: 'G-8J340ZNKN1',
}

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig)

/**
 * Capacitor WebViews need indexedDB persistence; getAuth()'s default can
 * break session restore and some Auth calls inside the native shell.
 */
function createAuth(): Auth {
  if (Capacitor.isNativePlatform()) {
    try {
      return initializeAuth(app, { persistence: indexedDBLocalPersistence })
    } catch {
      // Already initialized (e.g. HMR) — reuse.
      return getAuth(app)
    }
  }
  return getAuth(app)
}

export const auth = createAuth()
export const db = getFirestore(app)
export const storage = getStorage(app)
export const functions = getFunctions(app, 'us-central1')
export const googleProvider = new GoogleAuthProvider()
