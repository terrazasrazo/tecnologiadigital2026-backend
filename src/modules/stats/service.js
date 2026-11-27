import { fn, col, literal, Op } from 'sequelize';
import { config } from '../../config/index.js';
import { AppError } from '../../middlewares/error.js';
import {
  User,
  Role,
  Speaker,
  Location,
  Talk,
  TalkRegistration,
  Certificate,
  TALK_STATUSES,
  REGISTRATION_STATUSES,
} from '../../db/models/index.js';

function countPairs(rows, labelKey) {
  return rows.map((row) => ({
    [labelKey]: row[labelKey],
    count: Number(row.count),
  }));
}

/**
 * Estadísticas generales para el panel de administración:
 * usuarios (totales, por estado/rol/entidad/nivel), ponencias, asistencia y
 * constancias, más el desglose de registros por ponencia para las gráficas.
 */
export async function getStats() {
  const [
    usersTotal,
    usersByStatus,
    usersByRole,
    usersByEntity,
    usersByEducation,
    speakersTotal,
    locationsTotal,
    talksTotal,
    talksByStatus,
    certificatesTotal,
    registrationsByStatus,
    talks,
    registrationsByTalk,
  ] = await Promise.all([
    User.count(),
    User.count({ group: ['status'] }),
    User.count({ group: ['roleId'] }),
    User.findAll({
      attributes: ['entity', [fn('COUNT', col('id')), 'count']],
      where: { entity: { [Op.ne]: null } },
      group: ['entity'],
      order: [[literal('count'), 'DESC']],
      limit: 8,
      raw: true,
    }),
    User.findAll({
      attributes: ['educationLevel', [fn('COUNT', col('id')), 'count']],
      where: { educationLevel: { [Op.ne]: null } },
      group: ['educationLevel'],
      order: [[literal('count'), 'DESC']],
      limit: 8,
      raw: true,
    }),
    Speaker.count(),
    Location.count(),
    Talk.count(),
    Talk.count({ group: ['status'] }),
    Certificate.count(),
    TalkRegistration.count({ group: ['status'] }),
    Talk.findAll({
      attributes: ['id', 'title', 'date', 'startTime', 'endTime', 'status'],
      order: [
        ['date', 'ASC'],
        ['startTime', 'ASC'],
      ],
      raw: true,
    }),
    TalkRegistration.findAll({
      attributes: ['talkId', 'status', [fn('COUNT', col('id')), 'count']],
      group: ['talkId', 'status'],
      raw: true,
    }),
  ]);

  const roles = await Role.findAll({ attributes: ['id', 'name'], raw: true });
  const roleNameById = new Map(roles.map((r) => [r.id, r.name]));

  const statusCount = (rows, status) =>
    Number(rows.find((row) => row.status === status)?.count ?? 0);

  const byStatusTotal = (rows) =>
    rows.reduce((sum, row) => sum + Number(row.count), 0);

  const registeredTotal =
    byStatusTotal(registrationsByStatus) - statusCount(registrationsByStatus, 'cancelled');
  const attendedTotal = statusCount(registrationsByStatus, 'attended');

  // Registros agrupados por ponencia: { talkId: { registered, attended } }
  const perTalkMap = new Map();
  for (const row of registrationsByTalk) {
    const entry = perTalkMap.get(row.talkId) ?? { registered: 0, attended: 0 };
    const count = Number(row.count);
    if (row.status !== REGISTRATION_STATUSES.cancelled) entry.registered += count;
    if (row.status === REGISTRATION_STATUSES.attended) entry.attended += count;
    perTalkMap.set(row.talkId, entry);
  }

  return {
    users: {
      total: usersTotal,
      active: statusCount(usersByStatus, 'active'),
      pending: statusCount(usersByStatus, 'pending'),
      inactive: statusCount(usersByStatus, 'inactive'),
      byRole: usersByRole.map((row) => ({
        role: roleNameById.get(row.roleId) ?? 'desconocido',
        count: Number(row.count),
      })),
      byEntity: countPairs(usersByEntity, 'entity'),
      byEducationLevel: countPairs(usersByEducation, 'educationLevel'),
    },
    speakers: { total: speakersTotal },
    locations: { total: locationsTotal },
    talks: {
      total: talksTotal,
      byStatus: countPairs(talksByStatus, 'status'),
    },
    certificates: { total: certificatesTotal },
    attendance: {
      registered: registeredTotal,
      attended: attendedTotal,
      rate: registeredTotal > 0 ? Math.round((attendedTotal / registeredTotal) * 100) : 0,
    },
    perTalk: talks
      .filter((talk) => talk.status !== TALK_STATUSES.cancelled)
      .map((talk) => {
        const counts = perTalkMap.get(talk.id) ?? { registered: 0, attended: 0 };
        return {
          id: talk.id,
          title: talk.title,
          date: talk.date,
          startTime: talk.startTime,
          endTime: talk.endTime,
          status: talk.status,
          registered: counts.registered,
          attended: counts.attended,
        };
      }),
  };
}

/* Descargas CSV del panel (GET /api/stats/export) ------------------------- */

/** Etiquetas en español de los enums (espejo de las etiquetas del frontend). */
const USER_STATUS_LABELS = { pending: 'Pendiente', active: 'Activo', inactive: 'Inactivo' };
const TALK_STATUS_LABELS = { scheduled: 'Programada', cancelled: 'Cancelada' };
const REGISTRATION_STATUS_LABELS = {
  registered: 'Inscrito',
  attended: 'Asistió',
  cancelled: 'Cancelado',
};
const ROLE_LABELS = {
  admin: 'Administrador',
  organizador: 'Organizador',
  ponente: 'Ponente',
  asistente: 'Asistente',
};

const label = (map, value) => map[value] ?? value ?? '';

/** Fecha como `AAAA-MM-DD HH:mm` en la hora configurada del evento. */
function formatDateTime(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const shifted = new Date(date.getTime() + config.events.timezoneOffsetMinutes * 60_000);
  return shifted.toISOString().slice(0, 16).replace('T', ' ');
}

/** Orden del CSV de usuarios según la dimensión del gráfico que lo solicita. */
function userOrder(sort) {
  if (sort === 'entity') return [['entity', 'ASC'], ['name', 'ASC']];
  if (sort === 'educationLevel') return [['educationLevel', 'ASC'], ['name', 'ASC']];
  return [[{ model: Role, as: 'role' }, 'name', 'ASC'], ['name', 'ASC']];
}

const USER_EXPORT_FILENAMES = {
  role: 'usuarios-por-rol.csv',
  entity: 'usuarios-por-entidad.csv',
  educationLevel: 'usuarios-por-nivel-educativo.csv',
};

/** Usuarios con sus tablas asociadas: rol, perfil de ponente, constancia y registros. */
async function usersDataset(sort) {
  const users = await User.findAll({
    attributes: [
      'id',
      'name',
      'lastName',
      'email',
      'entity',
      'educationLevel',
      'phone',
      'status',
      'emailVerifiedAt',
      'lastLoginAt',
      'createdAt',
    ],
    include: [
      { association: 'role', attributes: ['name'] },
      { association: 'speakerProfile', attributes: ['institution'] },
      { association: 'certificate', attributes: ['code'] },
      { association: 'registrations', attributes: ['status'] },
      { association: 'createdTalks', attributes: ['id'] },
    ],
    order: userOrder(sort),
  });

  return {
    filename: USER_EXPORT_FILENAMES[sort] ?? USER_EXPORT_FILENAMES.role,
    columns: [
      { key: 'id', header: 'ID' },
      { key: 'name', header: 'Nombre' },
      { key: 'lastName', header: 'Apellidos' },
      { key: 'email', header: 'Correo' },
      { key: 'status', header: 'Estado' },
      { key: 'role', header: 'Rol' },
      { key: 'entity', header: 'Entidad' },
      { key: 'educationLevel', header: 'Nivel educativo' },
      { key: 'phone', header: 'Teléfono' },
      { key: 'emailVerified', header: 'Correo verificado' },
      { key: 'lastLoginAt', header: 'Último acceso' },
      { key: 'createdAt', header: 'Fecha de registro' },
      { key: 'speaker', header: 'Perfil de ponente' },
      { key: 'speakerInstitution', header: 'Institución (ponente)' },
      { key: 'certificate', header: 'Constancia' },
      { key: 'registeredTalks', header: 'Ponencias inscritas' },
      { key: 'attendedTalks', header: 'Asistencias' },
      { key: 'createdTalks', header: 'Ponencias creadas' },
    ],
    rows: users.map((user) => {
      const registrations = user.registrations ?? [];
      const registered = registrations.filter(
        (registration) => registration.status !== REGISTRATION_STATUSES.cancelled,
      ).length;
      const attended = registrations.filter(
        (registration) => registration.status === REGISTRATION_STATUSES.attended,
      ).length;

      return {
        id: user.id,
        name: user.name,
        lastName: user.lastName,
        email: user.email,
        status: label(USER_STATUS_LABELS, user.status),
        role: label(ROLE_LABELS, user.role?.name),
        entity: user.entity ?? '',
        educationLevel: user.educationLevel ?? '',
        phone: user.phone ?? '',
        emailVerified: user.emailVerifiedAt ? 'Sí' : 'No',
        lastLoginAt: formatDateTime(user.lastLoginAt),
        createdAt: formatDateTime(user.createdAt),
        speaker: user.speakerProfile ? 'Sí' : 'No',
        speakerInstitution: user.speakerProfile?.institution ?? '',
        certificate: user.certificate?.code ?? '',
        registeredTalks: registered,
        attendedTalks: attended,
        createdTalks: (user.createdTalks ?? []).length,
      };
    }),
  };
}

/** Ponencias con sus tablas asociadas: ubicación, ponentes, creador y registros. */
async function talksDataset() {
  const talks = await Talk.findAll({
    attributes: ['id', 'title', 'date', 'startTime', 'endTime', 'status'],
    include: [
      { association: 'location', attributes: ['name'] },
      { association: 'speakers', attributes: ['name'], through: { attributes: [] } },
      { association: 'creator', attributes: ['name', 'lastName'] },
      { association: 'registrations', attributes: ['status'] },
    ],
    order: [['status', 'ASC'], ['date', 'ASC'], ['startTime', 'ASC']],
  });

  return {
    filename: 'ponencias-por-estado.csv',
    columns: [
      { key: 'id', header: 'ID' },
      { key: 'title', header: 'Título' },
      { key: 'date', header: 'Fecha' },
      { key: 'startTime', header: 'Inicio' },
      { key: 'endTime', header: 'Fin' },
      { key: 'status', header: 'Estado' },
      { key: 'location', header: 'Ubicación' },
      { key: 'speakers', header: 'Ponentes' },
      { key: 'creator', header: 'Creador' },
      { key: 'registered', header: 'Inscritos' },
      { key: 'attended', header: 'Asistieron' },
    ],
    rows: talks.map((talk) => {
      const registrations = talk.registrations ?? [];
      return {
        id: talk.id,
        title: talk.title,
        date: talk.date,
        startTime: talk.startTime,
        endTime: talk.endTime,
        status: label(TALK_STATUS_LABELS, talk.status),
        location: talk.location?.name ?? '',
        speakers: (talk.speakers ?? []).map((speaker) => speaker.name).join(' | '),
        creator: talk.creator ? `${talk.creator.name} ${talk.creator.lastName}` : '',
        registered: registrations.filter(
          (registration) => registration.status !== REGISTRATION_STATUSES.cancelled,
        ).length,
        attended: registrations.filter(
          (registration) => registration.status === REGISTRATION_STATUSES.attended,
        ).length,
      };
    }),
  };
}

/** Registros de asistencia con sus tablas asociadas: usuario (y rol) y ponencia. */
async function registrationsDataset() {
  const registrations = await TalkRegistration.findAll({
    attributes: ['id', 'status', 'registeredAt', 'attendedAt'],
    include: [
      {
        association: 'user',
        attributes: ['name', 'lastName', 'email'],
        include: [{ association: 'role', attributes: ['name'] }],
      },
      { association: 'talk', attributes: ['title', 'date', 'startTime'] },
    ],
    order: [
      [{ model: Talk, as: 'talk' }, 'date', 'ASC'],
      [{ model: Talk, as: 'talk' }, 'startTime', 'ASC'],
      [{ model: User, as: 'user' }, 'name', 'ASC'],
    ],
  });

  return {
    filename: 'asistencia-por-ponencia.csv',
    columns: [
      { key: 'id', header: 'ID' },
      { key: 'talk', header: 'Ponencia' },
      { key: 'talkDate', header: 'Fecha de ponencia' },
      { key: 'talkStart', header: 'Hora de inicio' },
      { key: 'name', header: 'Nombre' },
      { key: 'lastName', header: 'Apellidos' },
      { key: 'email', header: 'Correo' },
      { key: 'role', header: 'Rol' },
      { key: 'status', header: 'Estado' },
      { key: 'registeredAt', header: 'Inscripción' },
      { key: 'attendedAt', header: 'Asistencia' },
    ],
    rows: registrations.map((registration) => ({
      id: registration.id,
      talk: registration.talk?.title ?? '',
      talkDate: registration.talk?.date ?? '',
      talkStart: registration.talk?.startTime ?? '',
      name: registration.user?.name ?? '',
      lastName: registration.user?.lastName ?? '',
      email: registration.user?.email ?? '',
      role: label(ROLE_LABELS, registration.user?.role?.name),
      status: label(REGISTRATION_STATUS_LABELS, registration.status),
      registeredAt: formatDateTime(registration.registeredAt),
      attendedAt: formatDateTime(registration.attendedAt),
    })),
  };
}

/**
 * Filas detalladas para las descargas CSV del panel (`GET /api/stats/export`).
 * Devuelve el nombre de archivo, las columnas (encabezados en español) y las filas.
 */
export async function exportDataset(dataset, sort = 'role') {
  if (dataset === 'users') return usersDataset(sort);
  if (dataset === 'talks') return talksDataset();
  if (dataset === 'registrations') return registrationsDataset();
  throw new AppError('Conjunto de datos no soportado', 400, 'VALIDATION_ERROR');
}
