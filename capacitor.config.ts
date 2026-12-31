import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.logposemap.navigation',
  appName: 'LogPoseMap',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
