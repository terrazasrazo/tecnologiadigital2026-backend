import * as statsService from './service.js';
import { toCsv } from './csv.js';

export async function summary(_req, res) {
  const result = await statsService.getStats();
  res.status(200).json(result);
}

/** `GET /api/stats/export` — CSV con el detalle detrás de cada gráfico. */
export async function exportData(req, res) {
  const { dataset, sort } = req.validatedQuery;
  const { filename, columns, rows } = await statsService.exportDataset(dataset, sort);

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(toCsv(columns, rows));
}
