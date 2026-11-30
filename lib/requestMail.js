// Fabrication et envoi de l'e-mail associé à une demande.
//
// Objet : "<Catégorie> - <Formulaire>" (ex. "Intervention technique - Ascenseur
// / Monte charges"), pour que la réception puisse trier avec des règles.
// Pour « Accès aux sites », le site choisi est ajouté : "... - Badge - Paris".

const path = require('path');
const { pool } = require('../db/pool');
const { sendEmail } = require('../utils/mailer');
const { layout, section, keyValues, pill, esc, COLORS } = require('../utils/mailLayout');
const { deliveriesFor } = require('../config/mail-routing');
const { describeSubmission, fieldValue } = require('./forms');
const { generateDocument } = require('./documents');
const { formatBytes } = require('./forms');
const { UPLOAD_DIR } = require('../utils/uploads');
const { createActionLink, actionButtons } = require('./requestActions');

// Un formulaire peut déclarer `subjectField` (ex. 'Site') : la valeur choisie
// (ex. « Paris » / « Versailles ») est ajoutée à la fin de l'objet, pour permettre
// des règles de tri dans la messagerie : "Accès aux sites - Badge - Paris".
function buildSubject(category, form, data) {
  let subject = `${category.title} - ${form.title}`;
  const extra = form.subjectField && data ? fieldValue(form, data, form.subjectField) : '';
  if (extra) subject += ` - ${extra}`;
  // Retire les retours à la ligne éventuels (en-tête SMTP)
  return subject.replace(/[\r\n]+/g, ' ');
}

// Dates saisies (AAAA-MM-JJ) affichées au format français dans l'e-mail
function frValue(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : value;
}

function buildBodies({ request, category, form, requester, sections, actions = { blocks: [], text: '' }, part, label, files = [] }) {
  const createdDate = new Date(request.created_at);
  const day = createdDate.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const hour = createdDate.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
  const created = `${day} à ${hour}`;
  const portal = process.env.PUBLIC_BASE_URL ? `${process.env.PUBLIC_BASE_URL.replace(/\/+$/, '')}/` : '';
  const who = `${requester.first_name} ${requester.last_name}`;

  const summary = [
    ['Demandeur', who],
    ['E-mail', `<a href="mailto:${esc(requester.email)}" style="color:${COLORS.accent};">${esc(requester.email)}</a>`, { html: true }],
    ['Envoyée le', created],
    ['Catégorie', category.title],
  ];

  const blocks = [
    `<tr><td style="padding:18px 32px 0;">${keyValues(summary)}</td></tr>`,
    ...actions.blocks,
    ...sections.map((s) => section(s.title, s.rows.map((r) => [r.label, frValue(r.value)]))),
  ];
  if (files.length) {
    blocks.push(section('Documents joints', files.map((f) => [f.name, `${f.size} · prêt à imprimer`])));
  }

  const html = layout({
    preheader: `${request.reference} · ${who} · ${category.title}${label ? ' · ' + label : ''}`,
    eyebrow: part ? `Nouvelle demande · ${label}` : 'Nouvelle demande',
    title: form.title,
    badges: pill(`Réf. ${request.reference}`, { color: COLORS.ink2, bg: COLORS.bg }) + ' ' + (label ? pill(label) : ''),
    blocks,
    footer:
      `Pour poser une question au demandeur, <strong>répondez simplement à cet e-mail</strong> : la réponse part à ${esc(who)}.` +
      (portal ? `<br>Demande enregistrée sur <a href="${esc(portal)}" style="color:${COLORS.accent};">SG+</a>.` : ''),
  });

  const text =
    `NOUVELLE DEMANDE${label ? ' - ' + label : ''}\n${form.title}\nRéf. ${request.reference}\n\n` +
    summary.map(([k, v], i) => `${k} : ${i === 1 ? requester.email : v}`).join('\n') +
    actions.text +
    sections.map((s) => `\n\n${s.title.toUpperCase()}\n` + s.rows.map((r) => `- ${r.label} : ${frValue(r.value)}`).join('\n')).join('') +
    (files.length ? `\n\nDOCUMENTS JOINTS\n` + files.map((f) => `- ${f.name}`).join('\n') : '') +
    `\n\nPour poser une question au demandeur, répondez à cet e-mail.` +
    (portal ? `\nSG+ : ${portal}` : '');

  return { html, text };
}

// Envoie la notification de la demande et enregistre le résultat en base.
// Ne lève jamais d'exception : la demande est déjà enregistrée, un échec
// d'e-mail ne doit pas la faire perdre (statut "failed", renvoi possible).
async function notifyRequest(requestId) {
  const { rows } = await pool.query(
    `SELECT r.*, u.first_name, u.last_name, u.email
       FROM requests r JOIN users u ON u.id = r.user_id WHERE r.id = $1`,
    [requestId]
  );
  if (rows.length === 0) return { status: 'failed', error: 'Demande introuvable' };
  const row = rows[0];

  const { getForm } = require('./forms');
  const found = getForm(row.category_key, row.form_key);
  if (!found) return { status: 'failed', error: 'Formulaire inconnu' };
  const { category, form } = found;

  const attachRows = (
    await pool.query('SELECT * FROM request_attachments WHERE request_id = $1 ORDER BY created_at', [requestId])
  ).rows;

  // Pièces jointes regroupées par étape : la table ne garde pas le numéro
  // d'étape, on le relit dans les données de la demande.
  const filesByStep = {};
  form.steps.forEach((step, i) => {
    if (step.type !== 'file-upload') return;
    const ids = (row.data[i + 1 + '-files'] || []).map((f) => f.id);
    filesByStep[i + 1] = attachRows.filter((a) => ids.includes(a.id));
  });

  // Documents générés joints à l'e-mail (propriété `attachToMail` du formulaire) :
  // un échec de génération ne doit jamais empêcher l'envoi de la demande.
  const generated = [];
  for (const format of Array.isArray(form.attachToMail) ? form.attachToMail : []) {
    try {
      const file = await generateDocument(format, { category, form, requester: row, data: row.data }, []);
      generated.push({ filename: file.filename, content: file.buffer, contentType: file.contentType });
    } catch (err) {
      console.error(`[notification] Document ${format} non joint (${row.reference}) :`, err.message);
    }
  }

  // Un e-mail par destinataire prévu (plusieurs si le formulaire est découpé,
  // voir SPLITS dans config/mail-routing.js). Un e-mail partiel ne contient que
  // ses étapes et leurs pièces jointes, jamais les documents générés.
  const results = [];
  const allTo = [];
  for (const delivery of deliveriesFor(row.category_key, row.form_key, row.data)) {
    const { to, part, label } = delivery;
    allTo.push(...to);
    const sections = describeSubmission(form, row.data, filesByStep, part);
    // Boutons de suivi (prise en charge / traitée), seulement s'il y a un destinataire
    let actions;
    try {
      actions = to.length ? actionButtons(await createActionLink(row.id, { part, to }), { part, label }) : undefined;
    } catch (err) {
      console.error(`[notification] Boutons de suivi non ajoutés (${row.reference}) :`, err.message);
    }
    // Documents générés (formulaire complet seulement) listés en bas de l'e-mail ;
    // les fichiers déposés apparaissent déjà dans leur étape.
    const docs = part ? [] : generated.map((g) => ({ name: g.filename, size: formatBytes(g.content.length) }));
    const { html, text } = buildBodies({ request: row, category, form, requester: row, sections, actions, part, label, files: docs });
    const files = part
      ? form.steps.flatMap((step, i) => ((step.mailParts || []).includes(part) ? filesByStep[i + 1] || [] : []))
      : attachRows;

    results.push(
      await sendEmail({
        to,
        subject: buildSubject(category, form, row.data) + (label ? ` - ${label}` : ''),
        html,
        text,
        replyTo: row.email,
        headers: { 'X-Nestor-Reference': row.reference, 'X-Nestor-Category': row.category_key },
        attachments: [
          ...files.map((a) => ({
            filename: a.original_name,
            path: path.join(UPLOAD_DIR, a.stored_name),
          })),
          ...(part ? [] : generated),
        ],
      })
    );
  }

  // Statut global : échec si un envoi échoue, envoyé si au moins un est parti
  // et aucun n'a échoué, "non configuré" si aucun destinataire n'existe.
  const failed = results.filter((r) => r.status === 'failed');
  const result = failed.length
    ? { status: 'failed', error: failed.map((r) => r.error).join(' ; ') }
    : results.some((r) => r.status === 'sent')
      ? { status: 'sent', error: null }
      : results[0] || { status: 'not_configured', error: null };
  const to = [...new Set(allTo)];

  await pool.query(
    `UPDATE requests
        SET notification_status = $1, notification_recipients = $2, notification_error = $3,
            notified_at = CASE WHEN $5::boolean THEN NOW() ELSE notified_at END
      WHERE id = $4`,
    [result.status, to.join(', ') || null, result.error, requestId, result.status === 'sent']
  );

  if (result.status === 'not_configured') {
    console.warn(`[notification] Aucun destinataire configuré pour ${row.category_key}/${row.form_key} (${row.reference}).`);
  }
  return result;
}

module.exports = { notifyRequest, buildSubject, buildBodies };
