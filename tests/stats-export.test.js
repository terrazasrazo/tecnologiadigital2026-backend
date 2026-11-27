import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { isDatabaseUp } from '../src/config/database.js';
import { toCsv } from '../src/modules/stats/csv.js';

const app = createApp();
const dbUp = await isDatabaseUp();

const ADMIN = { email: 'admin@tecnologiadigital.dev', password: 'Admin123!' };
const ASISTENTE = { email: 'asistente@tecnologiadigital.dev', password: 'Asistente123!' };

async function loginAs(credentials) {
  const res = await request(app).post('/api/auth/login').send(credentials);
  return res.body.tokens.accessToken;
}

describe('toCsv', () => {
  it('agrega el BOM UTF-8 y escapa comillas, comas y saltos de línea', () => {
    const csv = toCsv(
      [
        { key: 'name', header: 'Nombre' },
        { key: 'note', header: 'Nota' },
      ],
      [{ name: 'Instituto "Nacional", A.C.', note: 'línea1\nlínea2' }],
    );

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"Instituto ""Nacional"", A.C."');
    expect(csv).toContain('"línea1\nlínea2"');
  });

  it('representa los vacíos como campo en blanco y los números sin comillas', () => {
    const csv = toCsv([{ key: 'a', header: 'A' }], [{ a: null }, { a: 0 }, { a: 'x,y' }]);
    expect(csv).toBe('\uFEFFA\r\n\r\n0\r\n"x,y"\r\n');
  });
});

describe.skipIf(!dbUp)('GET /api/stats/export', () => {
  let adminToken;

  beforeAll(async () => {
    adminToken = await loginAs(ADMIN);
  });

  it('devuelve el CSV de usuarios con el modelo user y sus tablas asociadas', async () => {
    const res = await request(app)
      .get('/api/stats/export?dataset=users&sort=role')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('filename="usuarios-por-rol.csv"');
    expect(res.text.startsWith('\uFEFF')).toBe(true);
    expect(res.text).toContain('ID,Nombre,Apellidos,Correo,Estado,Rol');
    expect(res.text).toContain('Perfil de ponente');
    expect(res.text).toContain('Constancia');
    expect(res.text).toContain('Ponencias inscritas,Asistencias,Ponencias creadas');
    // Nunca se filtra el hash de contraseña.
    expect(res.text).not.toContain('password');
  });

  it('usa el nombre de archivo de la dimensión pedida', async () => {
    const res = await request(app)
      .get('/api/stats/export?dataset=users&sort=educationLevel')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain(
      'filename="usuarios-por-nivel-educativo.csv"',
    );
  });

  it('devuelve el CSV de ponencias con sus tablas asociadas', async () => {
    const res = await request(app)
      .get('/api/stats/export?dataset=talks')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('filename="ponencias-por-estado.csv"');
    expect(res.text).toContain('Título,Fecha,Inicio,Fin,Estado,Ubicación,Ponentes,Creador');
  });

  it('devuelve el CSV de asistencia con usuario y ponencia', async () => {
    const res = await request(app)
      .get('/api/stats/export?dataset=registrations')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain(
      'filename="asistencia-por-ponencia.csv"',
    );
    expect(res.text).toContain('Ponencia,Fecha de ponencia,Hora de inicio,Nombre,Apellidos,Correo');
  });

  it('rechaza a quien no sea administrador', async () => {
    const token = await loginAs(ASISTENTE);
    const res = await request(app)
      .get('/api/stats/export?dataset=users')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('valida el conjunto de datos', async () => {
    const res = await request(app)
      .get('/api/stats/export?dataset=desconocido')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
