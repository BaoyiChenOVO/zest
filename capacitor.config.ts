import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.xiaocuicheng.assistant',
  appName: '小脆橙',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
    backgroundColor: '#FFF9F2',
  },
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
};

export default config;
