// Explicit Vite development entry; never imported by the production application.
if (import.meta.env.DEV) {
  const { startTerrainQa } = await import('./terrain-app.ts');
  const dispose = startTerrainQa(document.querySelector<HTMLDivElement>('#qa-root')!);
  if (import.meta.hot) import.meta.hot.dispose(dispose);
} else {
  document.body.textContent = 'Ова проба је доступна само у развојном окружењу.';
}
export {};
