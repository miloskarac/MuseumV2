// Browser source uses Vite's extensionless imports. Resolve the same files for
// NullEngine tests without changing production imports or adding a dependency.
import { registerHooks } from 'node:module';
export const babylonResolution = registerHooks({ resolve(specifier, context, next) {
  try { return next(specifier, context); } catch (error) {
    if (specifier.startsWith('.') || specifier.startsWith('@babylonjs/')) {
      for (const extension of ['.ts', '.js']) {
        try { return next(specifier + extension, context); } catch { /* Try the next supported source extension. */ }
      }
    }
    throw error;
  }
} });
