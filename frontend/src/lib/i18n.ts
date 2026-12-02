import { create } from 'zustand';
import type { Language } from './api/v04';

/**
 * Interface language of each person (Settings > GUI > Language, kept on the server).
 *
 * Keys are the English text, so a missing translation falls back to English. Values are given in
 * the order of `ORDER`: Spanish, Catalan, French, German.
 */
export const LANGUAGES: ReadonlyArray<{ id: Language; label: string; short: string }> = [
  { id: 'en', label: 'English', short: 'Eng' },
  { id: 'es', label: 'Español', short: 'Esp' },
  { id: 'ca', label: 'Català', short: 'Cat' },
  { id: 'fr', label: 'Français', short: 'Fr' },
  { id: 'de', label: 'Deutsch', short: 'De' },
];

type Row = readonly [es: string, ca: string, fr: string, de: string];
const ORDER: Record<Exclude<Language, 'en'>, number> = { es: 0, ca: 1, fr: 2, de: 3 };

const TEXT: Record<string, Row> = {
  // Main panel and topbar
  Projects: ['Proyectos', 'Projectes', 'Projets', 'Projekte'],
  Studios: ['Estudios', 'Estudis', 'Studios', 'Studios'],
  Cost: ['Costes', 'Costos', 'Coûts', 'Kosten'],
  Tasks: ['Tareas', 'Tasques', 'Tâches', 'Aufgaben'],
  ENTITIES: ['ENTIDADES', 'ENTITATS', 'ENTITÉS', 'ENTITÄTEN'],
  TASKS: ['TAREAS', 'TASQUES', 'TÂCHES', 'AUFGABEN'],
  COST: ['COSTES', 'COSTOS', 'COÛTS', 'KOSTEN'],
  'REVIEW LINKS': ['ENLACES DE REVISIÓN', 'ENLLAÇOS DE REVISIÓ', 'LIENS DE REVUE', 'REVIEW-LINKS'],
  SETTINGS: ['AJUSTES', 'CONFIGURACIÓ', 'PARAMÈTRES', 'EINSTELLUNGEN'],
  'Main panels': ['Paneles principales', 'Panells principals', 'Panneaux principaux', 'Hauptbereiche'],
  'Tasks of all my projects': [
    'Tareas de todos mis proyectos',
    'Tasques de tots els meus projectes',
    'Tâches de tous mes projets',
    'Aufgaben aller meiner Projekte',
  ],
  'Tasks of all active projects': [
    'Tareas de todos los proyectos activos',
    'Tasques de tots els projectes actius',
    'Tâches de tous les projets actifs',
    'Aufgaben aller aktiven Projekte',
  ],
  'All active projects': [
    'Todos los proyectos activos',
    'Tots els projectes actius',
    'Tous les projets actifs',
    'Alle aktiven Projekte',
  ],
  'All my projects': ['Todos mis proyectos', 'Tots els meus projectes', 'Tous mes projets', 'Alle meine Projekte'],
  'Back to all projects': [
    'Volver a todos los proyectos',
    'Tornar a tots els projectes',
    'Retour à tous les projets',
    'Zurück zu allen Projekten',
  ],
  Notifications: ['Notificaciones', 'Notificacions', 'Notifications', 'Benachrichtigungen'],
  'Toggle theme': ['Cambiar tema', 'Canviar tema', 'Changer de thème', 'Design wechseln'],
  'Sign out': ['Cerrar sesión', 'Tancar sessió', 'Se déconnecter', 'Abmelden'],
  'My user': ['Mi usuario', 'El meu usuari', 'Mon utilisateur', 'Mein Benutzer'],
  Documentation: ['Documentación', 'Documentació', 'Documentation', 'Dokumentation'],
  'GUI settings': ['Ajustes de interfaz', 'Configuració de la interfície', "Réglages de l'interface", 'Oberfläche'],
  // Projects window
  'Find a project': ['Buscar un proyecto', 'Cercar un projecte', 'Chercher un projet', 'Projekt suchen'],
  'New project': ['Nuevo proyecto', 'Nou projecte', 'Nouveau projet', 'Neues Projekt'],
  'Projects to show': ['Proyectos a mostrar', 'Projectes a mostrar', 'Projets à afficher', 'Angezeigte Projekte'],
  Show: ['Mostrar', 'Mostra', 'Afficher', 'Anzeigen'],
  'All active': ['Todos los activos', 'Tots els actius', 'Tous les actifs', 'Alle aktiven'],
  'My projects': ['Mis proyectos', 'Els meus projectes', 'Mes projets', 'Meine Projekte'],
  Starred: ['Destacados', 'Destacats', 'Favoris', 'Markiert'],
  Archived: ['Archivados', 'Arxivats', 'Archivés', 'Archiviert'],
  Hidden: ['Ocultos', 'Amagats', 'Masqués', 'Ausgeblendet'],
  Layout: ['Disposición', 'Disposició', 'Disposition', 'Anordnung'],
  Grid: ['Cuadrícula', 'Quadrícula', 'Grille', 'Raster'],
  List: ['Lista', 'Llista', 'Liste', 'Liste'],
  Open: ['Abrir', 'Obrir', 'Ouvrir', 'Öffnen'],
  Star: ['Destacar', 'Destacar', 'Ajouter aux favoris', 'Markieren'],
  'Remove star': ['Quitar destacado', 'Treure destacat', 'Retirer des favoris', 'Markierung entfernen'],
  Hide: ['Ocultar', 'Amagar', 'Masquer', 'Ausblenden'],
  'Show again': ['Volver a mostrar', 'Tornar a mostrar', 'Réafficher', 'Wieder anzeigen'],
  'Cover image…': ['Imagen de portada…', 'Imatge de portada…', 'Image de couverture…', 'Titelbild…'],
  'Project settings': ['Ajustes del proyecto', 'Configuració del projecte', 'Réglages du projet', 'Projekteinstellungen'],
  'Archive…': ['Archivar…', 'Arxivar…', 'Archiver…', 'Archivieren…'],
  'Restore from archive': ['Restaurar del archivo', "Restaurar de l'arxiu", "Restaurer de l'archive", 'Aus dem Archiv holen'],
  'No project matches the search.': [
    'Ningún proyecto coincide con la búsqueda.',
    'Cap projecte coincideix amb la cerca.',
    'Aucun projet ne correspond à la recherche.',
    'Kein Projekt passt zur Suche.',
  ],
  'No description yet.': ['Sin descripción todavía.', 'Encara sense descripció.', 'Pas encore de description.', 'Noch keine Beschreibung.'],
  Active: ['Activo', 'Actiu', 'Actif', 'Aktiv'],
  'Archived (read-only)': ['Archivado (solo lectura)', 'Arxivat (només lectura)', 'Archivé (lecture seule)', 'Archiviert (schreibgeschützt)'],
  member: ['miembro', 'membre', 'membre', 'Mitglied'],
  'not a member': ['no es miembro', 'no és membre', 'non membre', 'kein Mitglied'],
  // Settings
  Settings: ['Ajustes', 'Configuració', 'Paramètres', 'Einstellungen'],
  'Settings panels': ['Paneles de ajustes', 'Panells de configuració', 'Panneaux de réglages', 'Einstellungsbereiche'],
  Organization: ['Organización', 'Organització', 'Organisation', 'Organisation'],
  Project: ['Proyecto', 'Projecte', 'Projet', 'Projekt'],
  Application: ['Aplicación', 'Aplicació', 'Application', 'Anwendung'],
  'Users & permissions': ['Usuarios y permisos', 'Usuaris i permisos', 'Utilisateurs et droits', 'Benutzer und Rechte'],
  'Companies & studios': ['Empresas y estudios', 'Empreses i estudis', 'Sociétés et studios', 'Firmen und Studios'],
  'Departments & tasks': ['Departamentos y tareas', 'Departaments i tasques', 'Départements et tâches', 'Abteilungen und Aufgaben'],
  General: ['General', 'General', 'Général', 'Allgemein'],
  'Audit & database': ['Auditoría y base de datos', 'Auditoria i base de dades', 'Audit et base de données', 'Protokoll und Datenbank'],
  GUI: ['Interfaz', 'Interfície', 'Interface', 'Oberfläche'],
  'All projects': ['Todos los proyectos', 'Tots els projectes', 'Tous les projets', 'Alle Projekte'],
  'Programs & system': ['Programas y sistema', 'Programes i sistema', 'Programmes et système', 'Programme und System'],
  Users: ['Usuarios', 'Usuaris', 'Utilisateurs', 'Benutzer'],
  'Members & permissions': ['Miembros y permisos', 'Membres i permisos', 'Membres et droits', 'Mitglieder und Rechte'],
  Roles: ['Roles', 'Rols', 'Rôles', 'Rollen'],
  'Role limits': ['Límites de rol', 'Límits de rol', 'Limites des rôles', 'Rollengrenzen'],
  'Minimum levels': ['Niveles mínimos', 'Nivells mínims', 'Niveaux minimums', 'Mindeststufen'],
  'Team time': ['Tiempo del equipo', "Temps de l'equip", "Temps de l'équipe", 'Teamzeit'],
  Companies: ['Empresas', 'Empreses', 'Sociétés', 'Firmen'],
  'Shares of the project': ['Participaciones del proyecto', 'Participacions del projecte', 'Parts du projet', 'Projektanteile'],
  Departments: ['Departamentos', 'Departaments', 'Départements', 'Abteilungen'],
  'Entity types': ['Tipos de entidad', "Tipus d'entitat", "Types d'entité", 'Entitätstypen'],
  'Default tasks': ['Tareas por defecto', 'Tasques per defecte', 'Tâches par défaut', 'Standardaufgaben'],
  Dependencies: ['Dependencias', 'Dependències', 'Dépendances', 'Abhängigkeiten'],
  'New projects': ['Proyectos nuevos', 'Projectes nous', 'Nouveaux projets', 'Neue Projekte'],
  Production: ['Producción', 'Producció', 'Production', 'Produktion'],
  Paths: ['Rutas', 'Rutes', 'Chemins', 'Pfade'],
  Rules: ['Reglas', 'Regles', 'Règles', 'Regeln'],
  'Audit of the project': ['Auditoría del proyecto', 'Auditoria del projecte', 'Audit du projet', 'Projektprotokoll'],
  'Audit of everything': ['Auditoría de todo', 'Auditoria de tot', 'Audit complet', 'Gesamtprotokoll'],
  Database: ['Base de datos', 'Base de dades', 'Base de données', 'Datenbank'],
  Applications: ['Aplicaciones', 'Aplicacions', 'Applications', 'Anwendungen'],
  Detection: ['Detección', 'Detecció', 'Détection', 'Erkennung'],
  'Calendars & Gantts': ['Calendarios y Gantts', 'Calendaris i Gantts', 'Calendriers et Gantts', 'Kalender und Gantts'],
  Email: ['Correo', 'Correu', 'E-mail', 'E-Mail'],
  'Selected project': ['Proyecto seleccionado', 'Projecte seleccionat', 'Projet sélectionné', 'Gewähltes Projekt'],
  Language: ['Idioma', 'Idioma', 'Langue', 'Sprache'],
  'Language of the interface, for your account on every device.': [
    'Idioma de la interfaz, para tu cuenta en todos los dispositivos.',
    'Idioma de la interfície, per al teu compte a tots els dispositius.',
    "Langue de l'interface, pour votre compte sur tous les appareils.",
    'Sprache der Oberfläche, für dein Konto auf allen Geräten.',
  ],
  Theme: ['Tema', 'Tema', 'Thème', 'Design'],
  Components: ['Componentes', 'Components', 'Composants', 'Komponenten'],
  // Studio panel
  'Studio settings': ['Ajustes del estudio', "Configuració de l'estudi", 'Réglages du studio', 'Studio-Einstellungen'],
  'New studio': ['Nuevo estudio', 'Nou estudi', 'Nouveau studio', 'Neues Studio'],
  // Cost
  Graphs: ['Gráficos', 'Gràfics', 'Graphiques', 'Diagramme'],
  'Budget & Financing': ['Presupuesto y financiación', 'Pressupost i finançament', 'Budget et financement', 'Budget und Finanzierung'],
  Spending: ['Gastos', 'Despeses', 'Dépenses', 'Ausgaben'],
  Cashflow: ['Flujo de caja', 'Flux de caixa', 'Trésorerie', 'Cashflow'],
  Saves: ['Versiones', 'Versions', 'Versions', 'Versionen'],
  'Review links': ['Enlaces de revisión', 'Enllaços de revisió', 'Liens de revue', 'Review-Links'],
  'Read-only': ['Solo lectura', 'Només lectura', 'Lecture seule', 'Schreibgeschützt'],
  'Download full PDF': ['Descargar PDF completo', 'Descarregar PDF complet', 'Télécharger le PDF complet', 'Ganzes PDF herunterladen'],
  'Financing plan': ['Plan de financiación', 'Pla de finançament', 'Plan de financement', 'Finanzierungsplan'],
  Calendar: ['Calendario', 'Calendari', 'Calendrier', 'Kalender'],
  Gantt: ['Gantt', 'Gantt', 'Gantt', 'Gantt'],
  Day: ['Día', 'Dia', 'Jour', 'Tag'],
  Week: ['Semana', 'Setmana', 'Semaine', 'Woche'],
  Month: ['Mes', 'Mes', 'Mois', 'Monat'],
  Year: ['Año', 'Any', 'Année', 'Jahr'],
  Today: ['Hoy', 'Avui', "Aujourd'hui", 'Heute'],
  Previous: ['Anterior', 'Anterior', 'Précédent', 'Zurück'],
  Next: ['Siguiente', 'Següent', 'Suivant', 'Weiter'],
  'Task done': ['Tarea hecha', 'Tasca feta', 'Tâche faite', 'Aufgabe erledigt'],
  'Task pending': ['Tarea pendiente', 'Tasca pendent', 'Tâche en attente', 'Aufgabe offen'],
  'Blocked by another task': [
    'Bloqueada por otra tarea',
    'Bloquejada per una altra tasca',
    'Bloquée par une autre tâche',
    'Von anderer Aufgabe blockiert',
  ],
  'No task involved': ['Sin tarea', 'Sense tasca', 'Aucune tâche', 'Keine Aufgabe'],
  'Total budget': ['Presupuesto total', 'Pressupost total', 'Budget total', 'Gesamtbudget'],
  'Add source': ['Añadir fuente', 'Afegir font', 'Ajouter une source', 'Quelle hinzufügen'],
  Save: ['Guardar', 'Desa', 'Enregistrer', 'Speichern'],
  Delete: ['Eliminar', 'Elimina', 'Supprimer', 'Löschen'],
  Cancel: ['Cancelar', 'Cancel·la', 'Annuler', 'Abbrechen'],
  // Login
  Username: ["Nombre de usuario", "Nom d'usuari", "Nom d'utilisateur", 'Benutzername'],
  Password: ['Contraseña', 'Contrasenya', 'Mot de passe', 'Passwort'],
};

const STORAGE = 'organum.language';

function initial(): Language {
  try {
    const v = localStorage.getItem(STORAGE);
    if (v && LANGUAGES.some((l) => l.id === v)) return v as Language;
  } catch {
    /* private mode */
  }
  return 'en';
}

interface I18nState {
  lang: Language;
  setLang: (lang: Language) => void;
}

export const useI18n = create<I18nState>((set) => ({
  lang: initial(),
  setLang: (lang) => {
    try {
      localStorage.setItem(STORAGE, lang);
    } catch {
      /* private mode */
    }
    document.documentElement.lang = lang;
    set({ lang });
  },
}));

/** Translate English text; `{name}` fields are filled from `vars`. */
export function translate(lang: Language, text: string, vars?: Record<string, string | number>): string {
  const row = lang === 'en' ? undefined : TEXT[text];
  let out = (row ? row[ORDER[lang as Exclude<Language, 'en'>]] : undefined) ?? text;
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.replace(`{${k}}`, String(v));
  return out;
}

/** `const t = useT(); t('Projects')`: re-renders when the language changes. */
export function useT(): (text: string, vars?: Record<string, string | number>) => string {
  const lang = useI18n((s) => s.lang);
  return (text, vars) => translate(lang, text, vars);
}

/** Every key has all four translations (checked by a unit test). */
export const TRANSLATED_KEYS = Object.keys(TEXT);
export function rowOf(key: string): Row | undefined {
  return TEXT[key];
}
