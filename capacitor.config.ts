import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.zest.assistant',
  appName: '星柚',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
    backgroundColor: '#F3F4F6',
  },
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
};

export default config;
