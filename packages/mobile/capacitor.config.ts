import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.derasarium.app.staging',
  appName: 'Derasarium',
  webDir: 'dist',
  backgroundColor: '#070a10',
  android: { allowMixedContent: false, minWebViewVersion: 108 },
  ios: { contentInset: 'never' },
}

export default config
