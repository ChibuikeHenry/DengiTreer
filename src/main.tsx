import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Capacitor } from '@capacitor/core'
import './index.css'
import App from './App.tsx'
import { applyNativeShellClass } from './lib/nativeShell'

applyNativeShellClass()

async function bootstrapNativeShell() {
  if (!Capacitor.isNativePlatform()) return
  try {
    const [{ StatusBar, Style }, { SplashScreen }] = await Promise.all([
      import('@capacitor/status-bar'),
      import('@capacitor/splash-screen'),
    ])
    await StatusBar.setStyle({ style: Style.Dark })
    await StatusBar.setBackgroundColor({ color: '#34611d' })
    await StatusBar.setOverlaysWebView({ overlay: false })
    await SplashScreen.hide()
  } catch {
    /* native plugins optional during web preview */
  }
}

void bootstrapNativeShell()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
