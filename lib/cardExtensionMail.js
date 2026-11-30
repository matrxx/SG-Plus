// E-mails des demandes exceptionnelles de prolongation des cartes ICOM / ICOMOS.
//
//  - notifyExtensionRequest : prévient les valideurs qu'une demande attend leur décision :
//    la boîte MAIL_RH et chaque compte actif ayant un rôle de CARDS_APPROVER_ROLES.
//  - notifyExtensionDecision : informe l'emprunteur de l'acceptation ou du refus.
//
// Un échec d'envoi n'empêche jamais l'enregistrement : la demande reste visible
// dans l'écran « Gestion RH / SG » de l'onglet Cartes ICOM.

const { pool } = require('../db/pool');
const { sendEmail, escapeHtml } = require('../utils/mailer');
const { layout, paragraph, panel, keyValues, button, pill, COLORS } = require('../utils/mailLayout');
const { addresses } = require('../config/mail-routing');
const { longDateFr } = require('./workdays');

// Rôles autorisés à accepter / refuser une demande (CARDS_APPROVER_ROLES, séparés par
// des virgules). Par défaut : « rh » seulement. En DEV : « rh,superAdmin » pour les tests.
const KNOWN_ROLES = ['agent', 'validator', 'admin', 'superAdmin', 'rh', 'sg'];
const APPROVER_ROLES = (() => {
  const wanted = String(process.env.CARDS_APPROVER_ROLES || 'rh').split(/[;,]/).map((x) => x.trim()).filter(Boolean);
  const known = wanted.filter((role) => KNOWN_ROLES.includes(role));
  if (known.length !== wanted.length) console.warn(`[cartes] CARDS_APPROVER_ROLES : rôle(s) inconnu(s) ignoré(s) : ${wanted.filter((r) => !known.includes(r)).join(', ')}`);
  return known.length ? known : ['rh'];
})();

async function approverEmails() {
  const { rows } = await pool.query(
    `SELECT email FROM users WHERE role::text = ANY($1::text[]) AND status = 'active' ORDER BY id`,
    [APPROVER_ROLES]
  );
  return rows.map((r) => r.email);
}

const portalUrl = () => (process.env.PUBLIC_BASE_URL ? `${process.env.PUBLIC_BASE_URL}/` : '');

function portalLine() {
  const portal = portalUrl();
  return {
    blocks: portal ? [panel(`<div style="margin:0 0 12px;line-height:21px;">Tout se passe dans l'onglet « Cartes ICOM » de SG+.</div>` + button(portal, 'Ouvrir SG+'))] : [],
    text: portal ? `\n\nPortail SG+ : ${portal} (onglet « Cartes ICOM »)` : '',
  };
}

function commentHtml(comment) {
  return `<div style="margin:6px 0 0;padding:10px 14px;border-left:3px solid #C9C3B9;background:#FAF9F7;white-space:pre-line;font-style:italic;font-weight:400;color:#4F4944;">${escapeHtml(comment)}</div>`;
}

async function notifyExtensionRequest({ reservationId, kind, label, startDate, endDate, days, comment, borrower }) {
  const to = [...new Set([...addresses().rh, ...(await approverEmails().catch(() => []))].map((e) => e.toLowerCase()))];
  const who = `${borrower.firstName || ''} ${borrower.lastName || ''}`.trim() || borrower.email;
  const p = portalLine();
  const subject = `Cartes ICOM - Demande de prolongation exceptionnelle (${kind})`;
  const html = layout({
    preheader: `${who} demande la ${label} pendant ${days} jours : décision attendue.`,
    eyebrow: 'Cartes ICOM · Décision attendue',
    title: 'Demande de prolongation exceptionnelle',
    badges: pill('En attente des RH', { color: '#8A5700', bg: '#FBF0DB' }),
    blocks: [
      paragraph(`<strong>${escapeHtml(who)}</strong> demande à emprunter une carte au-delà de la durée habituelle.`),
      `<tr><td style="padding:14px 32px 0;">${keyValues([
        ['Carte', label],
        ['Période', `du ${longDateFr(startDate)} au ${longDateFr(endDate)}`],
        ['Durée', `${days} jours`],
        ['Demandeur', `${who} · ${borrower.email}`],
        ['Commentaire', commentHtml(comment), { html: true }],
      ])}</td></tr>`,
      paragraph(`La carte est bloquée sur cette période en attendant votre décision. Acceptez ou refusez la demande dans <strong>Cartes ICOM › Gestion RH / SG</strong>.`),
      ...p.blocks,
    ],
    footer: `Pour poser une question à ${escapeHtml(who)}, répondez simplement à cet e-mail.`,
  });
  const text =
    `${who} (${borrower.email}) demande à emprunter la ${label} du ${longDateFr(startDate)} au ${longDateFr(endDate)} (${days} jours), au-delà de la durée habituelle.\n\n` +
    `Commentaire :\n${comment}\n\n` +
    `La carte est bloquée sur cette période en attendant votre décision. Acceptez ou refusez la demande dans l'onglet « Cartes ICOM », section « Gestion RH / SG ».` + p.text;
  const result = await sendEmail({ to, subject, html, text, replyTo: borrower.email, headers: { 'X-SG-Card-Extension': `demande-${reservationId}` } });
  if (!result.ok) console.warn(`[cartes] Demande de prolongation ${reservationId} : e-mail RH non envoyé (${result.status}).`);
  return result;
}

async function notifyExtensionDecision({ reservationId, approved, kind, label, startDate, endDate, note, borrower }) {
  const p = portalLine();
  const period = `du ${longDateFr(startDate)} au ${longDateFr(endDate)}`;
  const subject = `Cartes ICOM - Prolongation ${approved ? 'acceptée' : 'refusée'} (${kind})`;
  const body = approved
    ? `Votre demande d'emprunt de la <strong>${escapeHtml(label)}</strong> ${escapeHtml(period)} a été <strong>acceptée</strong> par les RH. ` +
      `Un rappel vous sera envoyé 1 jour ouvré avant la restitution.`
    : `Votre demande d'emprunt de la <strong>${escapeHtml(label)}</strong> ${escapeHtml(period)} a été <strong>refusée</strong> par les RH. ` +
      `La carte n'est pas réservée : vous pouvez faire une nouvelle réservation dans la durée habituelle.`;
  const html = layout({
    preheader: `Votre demande de prolongation pour la ${label} a été ${approved ? 'acceptée' : 'refusée'}.`,
    eyebrow: 'Cartes ICOM · Décision des RH',
    title: `Prolongation ${approved ? 'acceptée' : 'refusée'}`,
    badges: approved ? pill('Acceptée', { color: COLORS.ok, bg: COLORS.okBg }) : pill('Refusée', { color: '#B3261E', bg: '#FBE9E7' }),
    blocks: [
      paragraph(`Bonjour ${escapeHtml(borrower.firstName || '')},<br><br>${body}`),
      ...(note ? [`<tr><td style="padding:14px 32px 0;">${keyValues([['Commentaire des RH', commentHtml(note), { html: true }]])}</td></tr>`] : []),
      ...p.blocks,
    ],
    footer: 'Cet e-mail est envoyé automatiquement, merci de ne pas y répondre.',
  });
  const text =
    `Bonjour ${borrower.firstName || ''},\n\n` +
    (approved
      ? `Votre demande d'emprunt de la ${label} ${period} a été acceptée par les RH. Un rappel vous sera envoyé 1 jour ouvré avant la restitution.`
      : `Votre demande d'emprunt de la ${label} ${period} a été refusée par les RH. La carte n'est pas réservée : vous pouvez faire une nouvelle réservation dans la durée habituelle.`) +
    (note ? `\n\nCommentaire des RH :\n${note}` : '') + p.text;
  const result = await sendEmail({ to: borrower.email, subject, html, text, headers: { 'X-SG-Card-Extension': `decision-${reservationId}` } });
  if (!result.ok) console.warn(`[cartes] Décision de prolongation ${reservationId} : e-mail non envoyé à l'emprunteur (${result.status}).`);
  return result;
}

module.exports = { APPROVER_ROLES, notifyExtensionRequest, notifyExtensionDecision };
