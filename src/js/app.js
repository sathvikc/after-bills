if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register(new URL('../../sw.js', import.meta.url), { type: 'module' })
    .catch(error => console.error('After Bills could not enable offline access.', error));
}
