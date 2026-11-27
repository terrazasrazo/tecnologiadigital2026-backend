import { z } from 'zod';

/** Parámetros de `GET /api/stats/export`: qué conjunto exportar y cómo ordenarlo. */
export const exportQuerySchema = z.object({
  dataset: z.enum(['users', 'talks', 'registrations']),
  /** Solo aplica a `users` (la dimensión del gráfico que lo solicita). */
  sort: z.enum(['role', 'entity', 'educationLevel']).default('role'),
});
