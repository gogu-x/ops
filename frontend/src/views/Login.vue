<script setup lang="ts">
import { loginState } from '../utils/sso'

const { center, status } = loginState(sessionStorage)
</script>

<template>
  <main style="text-align:center;padding:20vh 1rem">
    <h2>OPS 运维平台</h2>
    <p v-if="status === 'forbidden'">当前账号没有可访问的 OPS 页面，请联系管理员开通查看权限。</p>
    <p v-else-if="status === 'failed'">OPS 登录验证失败。</p>
    <p v-else>你尚未登录 OPS。</p>
    <a v-if="center" :href="center" rel="noreferrer">返回项目中心</a>
    <p v-else>请返回原项目中心标签页，登录后重新打开 OPS。</p>
  </main>
</template>
