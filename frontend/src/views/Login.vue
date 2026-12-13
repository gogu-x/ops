<script setup lang="ts">
const center=import.meta.env.VITE_CENTER_URL||location.protocol+'//'+location.hostname+':5173/'
</script>
<template><main style="text-align:center;padding:20vh 1rem"><h2>OPS 运维平台</h2><p>请从项目中心登录并打开 OPS。</p><a :href="center">前往项目中心</a></main></template>
