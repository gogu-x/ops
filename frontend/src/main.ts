import { createApp } from 'vue'
import { createPinia } from 'pinia'
import ElementPlus from 'element-plus'
import 'element-plus/dist/index.css'
import './style.css'
import App from './App.vue'


async function start(){
  const code=new URLSearchParams(location.hash.slice(1)).get('sso')
  if(code){
    history.replaceState(null,'',location.pathname+location.search)
    sessionStorage.removeItem('ops_access_token')
    sessionStorage.removeItem('ops_user')
    try{
      const res=await fetch('/api/sso/exchange',{method:'POST',headers:{Authorization:'Bearer '+code}})
      if(!res.ok)throw Error()
      const {token,user}=await res.json()
      sessionStorage.setItem('ops_access_token',token)
      sessionStorage.setItem('ops_user',JSON.stringify(user))
    }catch{location.replace('/login');return}
  }
  const {default:router}=await import('./router')
  createApp(App).use(createPinia()).use(router).use(ElementPlus).mount('#app')

}
void start()
