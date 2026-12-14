import { createApp } from 'vue'
import { createPinia } from 'pinia'
import ElementPlus from 'element-plus'
import 'element-plus/dist/index.css'
import './style.css'
import App from './App.vue'
import { exchangeTicket } from './utils/sso'

async function start() {
  const code = new URLSearchParams(location.hash.slice(1)).get('sso')
  if (code) {
    history.replaceState(null, '', location.pathname + location.search)
    if (!await exchangeTicket(code, sessionStorage)) {
      location.replace('/login')
      return
    }
  }
  const { default: router } = await import('./router')
  createApp(App).use(createPinia()).use(router).use(ElementPlus).mount('#app')
}
void start()
