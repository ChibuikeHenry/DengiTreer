import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.dengitree.app',
  appName: 'DengiTree',
  webDir: 'dist',
  server: {
    // Match an authorized Firebase Auth / API-key domain so the WebView
    // is not treated as https://localhost (which breaks Auth).
    androidScheme: 'https',
    hostname: 'dengitree.web.app',
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: true,
      backgroundColor: '#34611d',
      showSpinner: false,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#34611d',
    },
    FirebaseAuthentication: {
      skipNativeAuth: false,
      providers: ['google.com'],
    },
  },
  android: {
    allowMixedContent: false,
  },
}

export default config
