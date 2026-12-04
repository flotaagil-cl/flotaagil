import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// Cobertura mínima exigida en sesión, API, horas, reservas, portal y flota (DoD: ≥ 70 % en lo tocado).
const MINIMO = { lines: 70, functions: 70, branches: 70, statements: 70 };

/**
 * Escribe dist/.vite/modulos.json: por cada chunk, sus módulos (rutas relativas a web/) y sus imports
 * estáticos. Lo lee scripts/verificar-carga.mjs para comprobar la carga diferida de las pantallas.
 */
function informeDeModulos(): Plugin {
  let raiz = '';
  // Vite entrega las rutas con «/» también en Windows.
  const relativo = (id: string) => (id.startsWith(`${raiz}/`) ? id.slice(raiz.length + 1) : id);
  return {
    name: 'flotaagil:informe-de-modulos',
    apply: 'build',
    configResolved(config) {
      raiz = config.root;
    },
    generateBundle(_opciones, paquete) {
      const chunks = Object.values(paquete)
        .filter((salida) => salida.type === 'chunk')
        .map((chunk) => ({
          archivo: chunk.fileName,
          entrada: chunk.isEntry,
          dinamico: chunk.isDynamicEntry,
          fachada: chunk.facadeModuleId ? relativo(chunk.facadeModuleId) : null,
          modulos: chunk.moduleIds.filter((id) => !id.startsWith('\0')).map(relativo),
          imports: chunk.imports,
        }));
      this.emitFile({ type: 'asset', fileName: '.vite/modulos.json', source: JSON.stringify({ chunks }, null, 2) });
    },
  };
}

declare const process: { env: Record<string, string | undefined> };

// Backend de desarrollo; otro destino sirve para probar contra un stack aislado.
const BACKEND = process.env.PROXY_BACKEND ?? 'http://127.0.0.1:8000';

export default defineConfig({
  plugins: [react(), informeDeModulos()],
  build: { manifest: true },
  server: {
    host: true,
    // En desarrollo el panel y la API quedan en el mismo origen: la cookie del refresh (Path=/api/auth/)
    // viaja sin CORS. El proxy reenvía Origin tal como lo manda el navegador (http://localhost:5173).
    // /ws: WebSocket del mapa en tiempo real (HU-02), mismo origen que el panel.
    proxy: { '/api': BACKEND, '/ws': { target: BACKEND.replace(/^http/, 'ws'), ws: true } },
  },
  test: {
    environment: 'jsdom',
    // Los formularios largos con userEvent superan los 5 s por defecto si la máquina está cargada.
    testTimeout: 20_000,
    setupFiles: ['./src/pruebas/setup.ts'],
    // HU-70: las pruebas no cargan mapas reales salvo las que lo piden (sin red: Leaflet simulado).
    env: { VITE_MAPA_PROVEEDOR: 'esquematico' },
    restoreMocks: true,
    // HU-37: las pruebas de src/diseno leen sus CSS (contraste de los tokens y que no haya colores sueltos).
    css: { include: [/src\/diseno\/.+\.css/] },
    coverage: {
      // Activada siempre: el CI corre `npx vitest run` y los umbrales se exigen igual.
      enabled: true,
      provider: 'v8',
      // Desde Vitest 4 (sin `coverage.all`) `include` es lo que hace contar también los archivos que
      // ninguna prueba carga (con 0 %); sin él, el umbral solo vería los archivos con pruebas.
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/api/esquema.d.ts', 'src/pruebas/**', 'src/**/*.test.{ts,tsx}', 'src/main.tsx'],
      thresholds: {
        'src/sesion/**': MINIMO,
        'src/api/**': MINIMO,
        'src/hora/**': MINIMO,
        'src/reservas/**': MINIMO,
        'src/formularios/**': MINIMO,
        'src/portal/**': MINIMO,
        'src/flota/**': MINIMO,
        'src/mapa/**': MINIMO,
        'src/diseno/**': MINIMO,
        'src/pedido/**': MINIMO,
        'src/viajes/**': MINIMO,
        'src/entorno.ts': MINIMO,
      },
    },
  },
});
