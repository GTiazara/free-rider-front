import '@ionic/vue/css/core.css';
import '@ionic/vue/css/normalize.css';
import '@ionic/vue/css/structure.css';
import '@ionic/vue/css/typography.css';
import '@ionic/vue/css/display.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './theme/design-tokens.css';

import { IonicVue } from '@ionic/vue';
import { createApp } from 'vue';
import App from './App.vue';
import router from './router';

const app = createApp(App).use(IonicVue, { mode: 'ios' }).use(router);

router.isReady().then(() => {
  app.mount('#app');
});
