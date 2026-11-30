// Traitement d'une demande par le service destinataire, depuis l'e-mail reçu.
//
// Chaque e-mail de demande contient des boutons qui mènent à une page de
// confirmation (GET : rien ne change, les antivirus de messagerie qui ouvrent
// les liens ne déclenchent donc aucune action). L'action n'est faite qu'au
// clic sur le bouton de cette page (POST).
//
//  - e-mail complet : « Je prends en charge » puis « Marquer comme traitée » ;
//    le demandeur est prévenu par e-mail quand sa demande est traitée ;
//  - e-mail partiel (ex. partie informatique d'une arrivée) : « Partie faite »,
//    visible dans le suivi, sans changer le statut de la demande.
//
// Le lien contient un jeton aléatoire ; seule son empreinte est en base.
// Durée de validité : REQUEST_ACTION_TTL_DAYS (30 jours par défaut).

const { pool } = require('../db/pool');
const { generateToken, hashToken } = require('../utils/tokens');
const { sendEmail } = require('../utils/mailer');
const { layout, panel, paragraph, keyValues, button, pill, esc, COLORS, FONT } = require('../utils/mailLayout');

const ACTION_TTL_DAYS = Math.max(1, parseInt(process.env.REQUEST_ACTION_TTL_DAYS || '30', 10) || 30);

function baseUrl() {
  return String(process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
}

// Crée le jeton d'un e-mail et renvoie l'URL de la page d'action
// (null si PUBLIC_BASE_URL n'est pas renseigné : l'e-mail part sans boutons).
async function createActionLink(requestId, { part = null, to = [] } = {}) {
  if (!baseUrl()) return null;
  const token = generateToken();
  await pool.query(
    `INSERT INTO request_action_tokens (request_id, token_hash, part, recipients, expires_at)
     VALUES ($1, $2, $3, $4, NOW() + ($5 || ' days')::interval)`,
    [requestId, hashToken(token), part, [].concat(to).join(', ') || null, String(ACTION_TTL_DAYS)]
  );
  return `${baseUrl()}/demande/action?t=${token}`;
}

// Encart « Suivi de la demande » placé en haut de l'e-mail du service, et son
// équivalent texte. { blocks: [<tr>…], text }
function actionButtons(link, { part, label } = {}) {
  if (!link) return { blocks: [], text: '' };
  const buttons = part
    ? [[`${link}&a=part`, `${label || 'Partie'} : c'est fait`, {}]]
    : [
        [`${link}&a=take`, 'Je prends en charge', { color: COLORS.ink, outline: true }],
        [`${link}&a=done`, 'Marquer comme traitée', {}],
      ];
  const intro = part
    ? `Une fois votre partie terminée, signalez-la en un clic : le demandeur le verra dans son suivi.`
    : `Indiquez où en est la demande en un clic : le demandeur suit le statut sur SG+ et reçoit un e-mail quand elle est traitée.`;
  const inner =
    `<div style="font-family:${FONT};font-size:14px;font-weight:700;color:${COLORS.ink};margin:0 0 4px;">Suivi de la demande</div>` +
    `<div style="margin:0 0 14px;line-height:21px;">${esc(intro)}</div>` +
    buttons.map(([href, t, opt]) => button(href, t, opt)).join('') +
    `<div style="font-size:12px;color:${COLORS.ink3};margin:4px 0 0;">Aucun compte nécessaire · lien personnel à cette demande, valable ${ACTION_TTL_DAYS} jours.</div>`;
  const text =
    '\n\nSUIVI DE LA DEMANDE (un clic, sans compte)\n' + buttons.map(([href, t]) => `- ${t} : ${href}`).join('\n');
  return { blocks: [panel(inner)], text };
}

// Jeton valide → { token, request } ; sinon null.
async function findByToken(rawToken) {
  if (!rawToken || !/^[a-f0-9]{64}$/.test(String(rawToken))) return null;
  const { rows } = await pool.query(
    `SELECT t.id AS token_id, t.part, t.recipients, t.expires_at,
            r.id, r.reference, r.title, r.category_key, r.form_key, r.status, r.created_at,
            r.taken_at, r.taken_by, r.treated_at, r.treated_by,
            u.first_name, u.last_name, u.email
       FROM request_action_tokens t
       JOIN requests r ON r.id = t.request_id
       JOIN users u ON u.id = r.user_id
      WHERE t.token_hash = $1 AND t.expires_at > NOW()`,
    [hashToken(rawToken)]
  );
  if (rows.length === 0) return null;
  const row = rows[0];
  const partDone = row.part
    ? (await pool.query(
        `SELECT actor, created_at FROM request_events WHERE request_id = $1 AND action = 'part_done' AND part = $2
          ORDER BY created_at LIMIT 1`,
        [row.id, row.part]
      )).rows[0] || null
    : null;
  return { ...row, partDone };
}

// Nom affiché dans le suivi : le nom saisi (facultatif) et/ou la boîte qui a reçu l'e-mail.
function actorLabel(name, recipients) {
  const clean = String(name || '').replace(/[\r\n<>]+/g, ' ').trim().slice(0, 80);
  const box = String(recipients || '').trim();
  if (clean && box) return `${clean} (${box})`;
  return clean || box || 'Service destinataire';
}

// Exécute une action. Renvoie { ok, code } ; code sert au message affiché.
async function performAction(rawToken, action, name) {
  const found = await findByToken(rawToken);
  if (!found) return { ok: false, code: 'invalid' };
  const actor = actorLabel(name, found.recipients);

  if (found.part) {
    if (action !== 'part') return { ok: false, code: 'invalid', found };
    if (found.partDone) return { ok: false, code: 'part_already', found };
    await pool.query(
      `INSERT INTO request_events (request_id, action, part, actor) VALUES ($1, 'part_done', $2, $3)`,
      [found.id, found.part, actor]
    );
    console.log(`[demandes] ${found.reference} : partie « ${found.part} » faite par ${actor}.`);
    return { ok: true, code: 'part_done', found };
  }

  if (action === 'take') {
    const { rows } = await pool.query(
      `UPDATE requests SET taken_at = NOW(), taken_by = $2, updated_at = NOW()
        WHERE id = $1 AND status = 'en_cours' AND taken_at IS NULL RETURNING id`,
      [found.id, actor]
    );
    if (rows.length === 0) return { ok: false, code: found.status === 'en_cours' ? 'take_already' : 'closed', found };
    await pool.query(`INSERT INTO request_events (request_id, action, actor) VALUES ($1, 'taken', $2)`, [found.id, actor]);
    console.log(`[demandes] ${found.reference} : prise en charge par ${actor}.`);
    return { ok: true, code: 'taken', found };
  }

  if (action === 'done') {
    const done = await markTreated(found.id, actor);
    if (!done) return { ok: false, code: 'closed', found };
    console.log(`[demandes] ${found.reference} : traitée par ${actor}.`);
    return { ok: true, code: 'treated', found };
  }

  return { ok: false, code: 'invalid', found };
}

// Passe une demande « en cours » à « traitée » et prévient le demandeur.
// Utilisé par les boutons de l'e-mail et par l'administration.
// Renvoie false si la demande n'était pas en cours (rien n'est changé).
async function markTreated(requestId, actor) {
  const { rows } = await pool.query(
    `UPDATE requests
        SET status = 'traitee', treated_at = NOW(), treated_by = $2,
            taken_at = COALESCE(taken_at, NOW()), taken_by = COALESCE(taken_by, $2), updated_at = NOW()
      WHERE id = $1 AND status = 'en_cours' RETURNING id`,
    [requestId, actor]
  );
  if (rows.length === 0) return false;
  await pool.query(`INSERT INTO request_events (request_id, action, actor) VALUES ($1, 'treated', $2)`, [requestId, actor]);
  // L'e-mail au demandeur ne doit jamais faire échouer l'action
  notifyRequesterTreated(requestId).catch((err) => console.error('[demandes] E-mail au demandeur :', err.message));
  return true;
}

async function notifyRequesterTreated(requestId) {
  const { rows } = await pool.query(
    `SELECT r.reference, r.title, r.category_key, r.form_key, r.created_at, r.treated_at, u.first_name, u.email
       FROM requests r JOIN users u ON u.id = r.user_id WHERE r.id = $1`,
    [requestId]
  );
  if (rows.length === 0) return;
  const r = rows[0];
  const portal = baseUrl() ? `${baseUrl()}/` : '';
  const { getForm } = require('./forms');
  const found = getForm(r.category_key, r.form_key);
  const dateOpts = { timeZone: 'Europe/Paris', day: 'numeric', month: 'long', year: 'numeric' };
  const created = new Date(r.created_at).toLocaleDateString('fr-FR', dateOpts);
  const treated = new Date(r.treated_at || Date.now()).toLocaleDateString('fr-FR', dateOpts);

  const blocks = [
    paragraph(`Bonjour ${esc(r.first_name)},<br><br>Bonne nouvelle : votre demande a été <strong style="color:${COLORS.ok};">traitée</strong> par le service concerné.`),
    `<tr><td style="padding:18px 32px 0;">${keyValues([
      ['Demande', r.title],
      ...(found ? [['Catégorie', found.category.title]] : []),
      ['Référence', r.reference],
      ['Envoyée le', created],
      ['Traitée le', treated],
    ])}</td></tr>`,
  ];
  if (portal) {
    blocks.push(panel(
      `<div style="margin:0 0 12px;line-height:21px;">Le détail et le suivi de la demande restent consultables dans «&nbsp;Suivre mes demandes&nbsp;».</div>` +
      button(portal, 'Voir mes demandes')
    ));
  }
  const html = layout({
    preheader: `Votre demande ${r.reference} (${r.title}) a été traitée.`,
    eyebrow: 'Suivi de votre demande',
    title: r.title,
    badges: pill('Traitée', { color: COLORS.ok, bg: COLORS.okBg }) + ' ' + pill(`Réf. ${r.reference}`, { color: COLORS.ink2, bg: COLORS.bg }),
    blocks,
    footer: `Une question sur cette demande ? Contactez directement le service concerné.<br>Cet e-mail est envoyé automatiquement, merci de ne pas y répondre.`,
  });
  const text =
    `Bonjour ${r.first_name},\n\nVotre demande « ${r.title} » (réf. ${r.reference}, envoyée le ${created}) a été traitée le ${treated} par le service concerné.\n` +
    (portal ? `\nVoir mes demandes : ${portal}\n` : '') +
    '\nE-mail automatique envoyé par SG+, merci de ne pas y répondre.';
  const result = await sendEmail({
    to: r.email,
    subject: `Demande traitée : ${r.title} (${r.reference})`,
    html,
    text,
    headers: { 'X-Nestor-Reference': r.reference },
  });
  if (!result.ok) console.warn(`[demandes] ${r.reference} : e-mail « traitée » non envoyé au demandeur (${result.status}).`);
}

// Historique d'une ou plusieurs demandes : { [requestId]: [{ action, part, actor, created_at }] }
async function eventsFor(requestIds) {
  const ids = [].concat(requestIds).map(Number).filter(Boolean);
  if (ids.length === 0) return {};
  const { rows } = await pool.query(
    `SELECT request_id, action, part, actor, created_at FROM request_events
      WHERE request_id = ANY($1::int[]) ORDER BY created_at`,
    [ids]
  );
  return rows.reduce((acc, e) => {
    (acc[e.request_id] = acc[e.request_id] || []).push({ action: e.action, part: e.part, actor: e.actor, created_at: e.created_at });
    return acc;
  }, {});
}

module.exports = { createActionLink, actionButtons, findByToken, performAction, markTreated, eventsFor, ACTION_TTL_DAYS };
