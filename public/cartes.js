// Onglet « Cartes ICOM » : tableau de disponibilité (anonyme), réservation,
// « mes réservations » et, pour les RH / SG / superAdmin, la gestion des cartes.
//
// Chargé après app.js : il en réutilise escapeHtml, readApiJson et describeApiError.
// L'API ne renvoie jamais l'identité des autres emprunteurs (voir routes/cards.js).

(function () {
  const DAY_LETTERS = ['D', 'L', 'M', 'M', 'J', 'V', 'S'];
  const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

  const CARD_COL = 190; // largeur de la colonne des noms de cartes (px)
  const state = { from: null, board: null, mine: [], manage: null, loaded: false, weeks: 0 };

  // ------------------------------------------------------------ dates (AAAA-MM-JJ, sans fuseau)
  const toDate = (s) => new Date(s + 'T12:00:00Z');
  const fmtDate = (d) => d.toISOString().slice(0, 10);
  const addDays = (s, n) => fmtDate(new Date(toDate(s).getTime() + n * 86400000));
  const diffDays = (a, b) => Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86400000);
  const dayNum = (s) => Number(s.slice(8, 10));
  const frShort = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
  const frLong = (s) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(toDate(s));
  const frMid = (s) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(toDate(s));
  const esc = (v) => (typeof escapeHtml === 'function' ? escapeHtml(v) : String(v));

  async function api(path, options) {
    const response = await fetch('/api/cards' + path, options);
    const data = await readApiJson(response);
    return { ok: response.ok, status: response.status, data };
  }
  const post = (path, body) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });

  function say(id, message, isError) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = message || '';
    el.classList.toggle('is-error', !!isError);
    el.classList.toggle('is-ok', !isError && !!message);
  }

  // ------------------------------------------------------------ tableau
  function cellState(card, day, today) {
    if (!day.working) return { cls: 'is-closed', label: 'fermé' + (day.closedReason ? ` (${day.closedReason.toLowerCase()})` : '') };
    const busy = (card.busy || []).find((b) => b.start <= day.date && b.end >= day.date);
    if (busy && busy.pending) return { cls: 'is-pending', label: busy.mine ? 'ma demande, en attente de validation RH' : 'en attente de validation RH' };
    if (busy) return busy.mine ? { cls: 'is-mine', label: 'ma réservation' } : { cls: 'is-busy', label: 'indisponible' };
    if (day.date < today) return { cls: 'is-past', label: 'passé' };
    return { cls: 'is-free', label: 'disponible' };
  }

  function renderBoard() {
    const host = document.getElementById('cartes-board');
    const b = state.board;
    if (!host || !b) return;

    if (b.cards.length === 0) {
      host.innerHTML = '<div class="admin-empty-state">Aucune carte n\'est encore configurée. Les RH ou le SG peuvent les ajouter.</div>';
      return;
    }

    // en-têtes : une ligne par semaine, puis une ligne de jours
    const weeks = [];
    for (let i = 0; i < b.days.length; i += 7) weeks.push(b.days.slice(i, i + 7));
    const head1 = weeks.map((w) => `<th colspan="${w.length}" class="cb-week" scope="colgroup">Semaine du ${esc(frShort(w[0].date))}</th>`).join('');
    const head2 = b.days.map((d) => {
      const isToday = d.date === b.today;
      return `<th scope="col" class="cb-day${d.working ? '' : ' is-closed'}${isToday ? ' is-today' : ''}" title="${esc(frLong(d.date))}${d.closedReason ? ' — ' + esc(d.closedReason) : ''}"><span class="cb-dow">${DAY_LETTERS[toDate(d.date).getUTCDay()]}</span><span class="cb-dom">${dayNum(d.date)}</span></th>`;
    }).join('');

    const rows = b.cards.map((card) => {
      const cellList = [];
      for (let i = 0; i < b.days.length; i++) {
        const d = b.days[i];

        // Gestionnaire (RH / SG) : une réservation est un seul bloc, au nom de l'emprunteur
        // (week-ends compris : la carte reste empruntée). L'API ne renvoie ce nom qu'à eux.
        const held = b.canManage ? (card.busy || []).find((x) => x.start <= d.date && x.end >= d.date) : null;
        if (held && held.borrower) {
          let j = i;
          while (j + 1 < b.days.length && b.days[j + 1].date <= held.end) j++;
          const who = `${held.borrower.firstName} ${held.borrower.lastName}`.trim();
          const title = `${card.label} : ${who} (${held.borrower.email}), du ${frShort(held.start)} au ${frShort(held.end)}${held.pending ? ' — en attente de validation RH' : ''}`;
          cellList.push(`<td class="cb-cell cb-span ${held.pending ? 'is-pending' : held.mine ? 'is-mine' : 'is-busy'}" colspan="${j - i + 1}" title="${esc(title)}" aria-label="${esc(title)}"><span class="cb-name">${esc(who)}</span></td>`);
          i = j;
          continue;
        }

        const st = cellState(card, d, b.today);
        const isToday = d.date === b.today ? ' is-today' : '';
        const title = `${card.label}, ${frLong(d.date)} : ${st.label}`;
        if (st.cls === 'is-free') {
          cellList.push(`<td class="cb-cell is-free${isToday}" data-date="${esc(d.date)}"><button type="button" class="cb-btn" title="${esc(title)}" aria-label="${esc(title)}" data-onclick="cartesPick('${esc(card.kind)}', '${esc(d.date)}', this)"></button></td>`);
        } else {
          cellList.push(`<td class="cb-cell ${st.cls}${isToday}" title="${esc(title)}" aria-label="${esc(title)}"></td>`);
        }
      }
      const cells = cellList.join('');
      const off = card.active ? '' : ' <span class="cb-off">(désactivée)</span>';
      return `<tr data-kind="${esc(card.kind)}" data-card="${esc(card.label)}"><th scope="row" class="cb-card"><span class="cb-kind">${esc(card.kind)}</span> ${esc(card.label)}${off}</th>${cells}</tr>`;
    }).join('');

    host.innerHTML = `<table class="cartes-board" style="min-width:${CARD_COL + b.days.length * 26}px">
      <thead><tr><th class="cb-corner" rowspan="2" scope="col">Carte</th>${head1}</tr><tr>${head2}</tr></thead>
      <tbody>${rows}</tbody></table>`;
    applySelection();
  }

  // Met en évidence sur le tableau le jour de retrait, le jour de restitution et la période entre les deux
  function applySelection() {
    const host = document.getElementById('cartes-board');
    const kindSel = document.getElementById('cartes-kind');
    if (!host || !kindSel) return;
    const start = document.getElementById('cartes-start').value;
    const end = document.getElementById('cartes-end').value;
    host.querySelectorAll('.is-sel-start, .is-sel-end, .is-sel-range').forEach((el) => el.classList.remove('is-sel-start', 'is-sel-end', 'is-sel-range'));
    if (!start) return;
    host.querySelectorAll('tr[data-kind]').forEach((tr) => {
      if (tr.dataset.kind !== kindSel.value) return;
      // la carte précise cliquée si on la connaît, sinon toutes les cartes du type choisi
      if (state.pickedCard && state.pickedKind === kindSel.value && tr.dataset.card !== state.pickedCard) return;
      tr.querySelectorAll('td[data-date]').forEach((td) => {
        const d = td.dataset.date;
        if (d === start) td.classList.add('is-sel-start');
        else if (end && d === end) td.classList.add('is-sel-end');
        else if (end && d > start && d < end) td.classList.add('is-sel-range');
      });
    });
  }

  // Nombre de semaines affichées : autant que la largeur le permet (colonnes d'au moins ~34 px), de 4 à 8.
  function autoWeeks() {
    const host = document.getElementById('cartes-board');
    const width = host ? host.clientWidth : 0;
    if (!width) return 4;
    return Math.max(4, Math.min(8, Math.floor((width - CARD_COL) / 34 / 7)));
  }

  async function loadBoard() {
    const weeks = autoWeeks();
    const { ok, data } = await api('/board' + (state.from ? `?from=${state.from}&weeks=${weeks}` : `?weeks=${weeks}`));
    if (!ok) {
      const host = document.getElementById('cartes-board');
      if (host) host.innerHTML = '<div class="admin-empty-state">Impossible de charger le tableau.</div>';
      return;
    }
    state.board = data;
    state.from = data.from;
    state.weeks = data.days.length / 7;

    const rules = document.getElementById('cartes-rules');
    if (rules) {
      rules.textContent = `Une carte se réserve pour ${data.rules.maxDays === 7 ? 'une semaine' : data.rules.maxDays + ' jours'} au plus. Exceptionnellement, une durée plus longue (${data.rules.maxDaysExceptional / 7} semaines maximum) peut être demandée en la justifiant dans le commentaire, sous réserve de validation par les RH. Une seule carte à la fois : ICOM ou ICOMOS, pas les deux en même temps. Retrait et restitution un jour ouvré ; un rappel vous est envoyé 1 jour ouvré avant la restitution.`;
    }

    // types de carte proposés (liste fournie par le serveur)
    const kindSel = document.getElementById('cartes-kind');
    if (kindSel && kindSel.options.length === 0) {
      kindSel.innerHTML = data.kinds.map((k) => `<option value="${esc(k)}">${esc(k)}</option>`).join('');
    }
    // Légende et note : un gestionnaire voit les noms, les autres seulement « indisponible »
    const legendBusy = document.getElementById('cartes-legend-busy');
    const note = document.getElementById('cartes-board-note');
    if (legendBusy) legendBusy.textContent = data.canManage ? 'Réservée (nom de l\'emprunteur)' : 'Indisponible';
    if (note) {
      note.textContent = data.canManage
        ? 'En tant que RH / SG, vous voyez qui a emprunté chaque carte (survolez un bloc pour l\'e-mail et les dates). Les autres agents voient seulement « indisponible ». Cliquez sur un jour disponible pour choisir des dates.'
        : 'Le tableau est anonyme : une carte réservée apparaît simplement comme indisponible. Cliquez sur un jour disponible pour choisir vos dates.';
    }
    renderBoard();
    const manage = document.getElementById('cartes-manage');
    if (manage) manage.style.display = data.canManage ? 'block' : 'none';
  }

  // ------------------------------------------------------------ mes réservations
  const REASON_TEXT = { vacances: 'départ en vacances', deplacement: 'déplacement' };
  const STATUS_TEXT = { active: 'En cours', pending: 'En attente RH', returned: 'Restituée', cancelled: 'Annulée', refused: 'Refusée' };
  const STATUS_BADGE = { active: 'status-active', pending: 'status-pending', refused: 'status-expired' };
  const isHolding = (status) => status === 'active' || status === 'pending';
  const commentBlock = (label, text) => (text ? `<div class="cartes-res-comment"><span class="cartes-res-comment-label">${esc(label)} :</span> ${esc(text)}</div>` : '');
  const period = (r) => {
    const days = diffDays(r.startDate, r.endDate);
    return `Du ${frMid(r.startDate)} au ${frMid(r.endDate)} (${days} jour${days > 1 ? 's' : ''})`;
  };

  // Une réservation de « Mes réservations » (en cours ou historique)
  function mineItem(r) {
    const actions = r.canCancel
      ? `<button type="button" class="admin-delete-btn" data-onclick="cartesCancel(${Number(r.id)})">${r.status === 'pending' ? 'Annuler la demande' : 'Annuler'}</button>`
      : r.canReturn ? `<button type="button" class="admin-save-btn" data-onclick="cartesReturn(${Number(r.id)})">Restituer la carte</button>` : '';
    const extra = r.needsApproval ? 'Prolongation exceptionnelle' : r.extended ? (REASON_TEXT[r.reason] || 'Durée prolongée') : '';
    const notes = [];
    if (r.status === 'active') notes.push(`Rappel le ${frMid(r.reminderDate)}`);
    if (r.status === 'pending') notes.push('Carte bloquée pour vous en attendant la décision des RH');
    return `<article class="cartes-res${isHolding(r.status) ? '' : ' is-closed'}">
      <div class="cartes-res-main">
        <div class="cartes-res-title">${esc(r.cardLabel)} <span class="admin-badge ${STATUS_BADGE[r.status] || 'status-disabled'}">${esc(STATUS_TEXT[r.status] || r.status)}</span></div>
        <div class="cartes-res-meta">${esc(period(r))}</div>
        ${extra || notes.length ? `<div class="cartes-res-meta">${esc([extra, ...notes].filter(Boolean).join(' · '))}</div>` : ''}
        ${commentBlock('Votre commentaire', r.comment)}
        ${commentBlock('Réponse des RH', r.decisionNote)}
      </div>
      ${actions ? `<div class="cartes-res-actions">${actions}</div>` : ''}
    </article>`;
  }

  // En cours / à venir en premier ; le reste (annulées, restituées, refusées) dans l'historique replié
  function renderMine() {
    const host = document.getElementById('cartes-mine');
    if (!host) return;
    const current = state.mine.filter((r) => isHolding(r.status));
    const past = state.mine.filter((r) => !isHolding(r.status));
    host.innerHTML = current.length
      ? `<div class="cartes-res-list">${current.map(mineItem).join('')}</div>`
      : '<div class="cartes-empty">Aucune réservation en cours.</div>';
    const history = document.getElementById('cartes-history');
    const list = document.getElementById('cartes-history-list');
    const count = document.getElementById('cartes-history-count');
    if (history && list) {
      history.style.display = past.length ? 'block' : 'none';
      list.innerHTML = `<div class="cartes-res-list">${past.map(mineItem).join('')}</div>`;
      if (count) count.textContent = past.length;
    }
  }

  async function loadMine() {
    const { ok, data } = await api('/mine');
    state.mine = ok && Array.isArray(data.reservations) ? data.reservations : [];
    renderMine();
  }

  // ------------------------------------------------------------ formulaire de réservation
  function formValues() {
    return {
      kind: document.getElementById('cartes-kind').value,
      startDate: document.getElementById('cartes-start').value,
      endDate: document.getElementById('cartes-end').value,
      comment: document.getElementById('cartes-comment').value.trim(),
    };
  }

  // Aide à la saisie : au-delà d'une semaine, demande exceptionnelle (commentaire
  // obligatoire, validation RH). Le serveur contrôle tout.
  function updateForm() {
    applySelection();
    const rules = state.board && state.board.rules;
    const { startDate, endDate, comment } = formValues();
    const hint = document.getElementById('cartes-duration');
    const commentReq = document.getElementById('cartes-comment-req');
    const submit = document.getElementById('cartes-submit');
    if (!rules || !hint) return;
    hint.textContent = '';
    hint.classList.remove('is-error');
    let exceptional = false;
    if (startDate && endDate) {
      const days = diffDays(startDate, endDate);
      const span = `${days} jour${days > 1 ? 's' : ''} entre le retrait et la restitution`;
      if (days < 0) { hint.textContent = 'La restitution doit être après le retrait.'; hint.classList.add('is-error'); }
      else if (days > rules.maxDaysExceptional) {
        hint.textContent = `Même à titre exceptionnel, la durée ne peut pas dépasser ${rules.maxDaysExceptional / 7} semaines.`;
        hint.classList.add('is-error');
      } else if (days > rules.maxDays) {
        exceptional = true;
        hint.textContent = `${span} : durée exceptionnelle. Justifiez la demande dans le commentaire ; elle sera soumise à la validation des RH.`;
        if (!comment) hint.classList.add('is-error');
      } else {
        hint.textContent = span + '.';
      }
    }
    if (commentReq) commentReq.style.display = exceptional ? 'inline' : 'none';
    if (submit) submit.textContent = exceptional ? 'Envoyer la demande aux RH' : 'Réserver';
  }

  // Clic sur un jour libre du tableau : 1er clic = retrait, 2e clic = restitution
  function pick(kind, date, srcEl) {
    const tr = srcEl && srcEl.closest ? srcEl.closest('tr') : null;
    state.pickedCard = tr ? tr.dataset.card : '';
    state.pickedKind = kind;
    const kindSel = document.getElementById('cartes-kind');
    const start = document.getElementById('cartes-start');
    const end = document.getElementById('cartes-end');
    if (kindSel.value !== kind) { kindSel.value = kind; start.value = ''; end.value = ''; }
    if (!start.value || (start.value && end.value) || date < start.value) { start.value = date; end.value = ''; }
    else end.value = date;
    say('cartes-msg', '');
    updateForm();
    (end.value ? document.getElementById('cartes-submit') : end).focus({ preventScroll: true });
  }

  async function reserve() {
    const v = formValues();
    if (!v.startDate || !v.endDate) { say('cartes-msg', 'Choisissez la date de retrait et la date de restitution.', true); return; }
    const btn = document.getElementById('cartes-submit');
    btn.disabled = true;
    say('cartes-msg', 'Réservation en cours…');
    try {
      const { ok, data } = await post('/reservations', { kind: v.kind, startDate: v.startDate, endDate: v.endDate, comment: v.comment || null });
      if (!ok) { say('cartes-msg', data.error || 'Réservation impossible.', true); return; }
      const r = data.reservation;
      say('cartes-msg', r.status === 'pending'
        ? `Demande envoyée aux RH : ${r.cardLabel}, du ${frShort(r.startDate)} au ${frShort(r.endDate)}. La carte vous est réservée en attendant leur décision, qui vous sera envoyée par e-mail.`
        : `Réservé : ${r.cardLabel}, du ${frShort(r.startDate)} au ${frShort(r.endDate)}. Un rappel vous sera envoyé le ${frShort(r.reminderDate)}.`);
      document.getElementById('cartes-start').value = '';
      document.getElementById('cartes-end').value = '';
      document.getElementById('cartes-comment').value = '';
      updateForm();
      await refresh();
    } catch (err) {
      say('cartes-msg', describeApiError(err, 'Réservation impossible.'), true);
    } finally {
      btn.disabled = false;
    }
  }

  async function closeReservation(kind, id) {
    const r = state.mine.find((x) => x.id === Number(id));
    const question = kind === 'cancel'
      ? (r && r.status === 'pending' ? 'Annuler cette demande de prolongation ?' : 'Annuler cette réservation ?')
      : 'Confirmer la restitution de la carte ?';
    if (!window.confirm(question)) return;
    const { ok, data } = await post(`/reservations/${Number(id)}/${kind}`);
    if (!ok) { window.alert(data.error || 'Action impossible.'); return; }
    await refresh();
  }

  // ------------------------------------------------------------ gestion RH / SG
  function renderManage() {
    const m = state.manage;
    const cardsHost = document.getElementById('cartes-manage-cards');
    const resHost = document.getElementById('cartes-manage-reservations');
    if (!m || !cardsHost || !resHost) return;

    const newKind = document.getElementById('cartes-new-kind');
    if (newKind && newKind.options.length === 0 && state.board) newKind.innerHTML = state.board.kinds.map((k) => `<option value="${esc(k)}">${esc(k)}</option>`).join('');

    cardsHost.innerHTML = m.cards.length === 0
      ? '<div class="cartes-empty">Aucune carte. Ajoutez la première ci-dessous.</div>'
      : `<div class="cartes-mcard-list">${m.cards.map((c) => `<div class="cartes-mcard${c.active ? '' : ' is-off'}">
          <div class="cartes-mcard-name"><span class="cartes-kind-tag">${esc(c.kind)}</span>${esc(c.label)} <span class="admin-badge ${c.active ? 'status-active' : 'status-disabled'}">${c.active ? 'Active' : 'Désactivée'}</span></div>
          <div class="cartes-mcard-actions">
            <button type="button" class="admin-save-btn" data-onclick="cartesToggleCard(${Number(c.id)}, ${c.active ? 'false' : 'true'})">${c.active ? 'Désactiver' : 'Réactiver'}</button>
            ${c.reservationCount === 0 ? `<button type="button" class="admin-delete-btn" data-onclick="cartesDeleteCard(${Number(c.id)})">Supprimer</button>` : ''}
          </div>
        </div>`).join('')}</div>`;

    const pending = m.reservations.filter((r) => r.status === 'pending');
    const confirmed = m.reservations.filter((r) => r.status !== 'pending');
    const pendingHost = document.getElementById('cartes-manage-pending');
    const setCount = (id, n) => { const el = document.getElementById(id); if (el) el.textContent = n ? String(n) : ''; };
    setCount('cartes-manage-pending-count', pending.length);
    setCount('cartes-manage-res-count', confirmed.length);
    const pendingBlock = document.getElementById('cartes-manage-pending-block');
    if (pendingBlock) pendingBlock.classList.toggle('has-items', pending.length > 0);
    if (pendingHost) {
      pendingHost.innerHTML = pending.length === 0
        ? '<div class="cartes-empty">Aucune demande en attente.</div>'
        : `<div class="cartes-res-list">${pending.map((r) => {
          const who = `${r.borrower.firstName} ${r.borrower.lastName}`.trim();
          const actions = m.canApprove
            ? `<button type="button" class="admin-save-btn" data-onclick="cartesDecide('approve', ${Number(r.id)})">Accepter</button>
               <button type="button" class="admin-delete-btn" data-onclick="cartesDecide('refuse', ${Number(r.id)})">Refuser</button>`
            : '<span class="cartes-res-meta">Décision réservée aux RH</span>';
          return `<article class="cartes-res">
            <div class="cartes-res-main">
              <div class="cartes-res-title">${esc(who)} <span class="admin-badge status-pending">En attente RH</span></div>
              <div class="cartes-res-meta">${esc(r.borrower.email)}</div>
              <div class="cartes-res-meta">${esc(r.cardLabel)} · ${esc(period(r))}</div>
              ${commentBlock('Commentaire', r.comment)}
            </div>
            <div class="cartes-res-actions">${actions}</div>
          </article>`;
        }).join('')}</div>`;
    }

    resHost.innerHTML = confirmed.length === 0
      ? '<div class="cartes-empty">Aucune réservation en cours.</div>'
      : `<div class="cartes-res-list">${confirmed.map((r) => {
          const who = `${r.borrower.firstName} ${r.borrower.lastName}`.trim();
          const rem = r.reminderSentAt ? 'Rappel envoyé' : `Rappel prévu le ${frShort(r.reminderDate)}${r.reminderStatus && r.reminderStatus !== 'sent' ? ` (${r.reminderStatus === 'smtp_disabled' ? 'messagerie non configurée' : r.reminderStatus})` : ''}`;
          const extra = r.needsApproval ? 'Prolongation exceptionnelle validée' : r.extended ? (REASON_TEXT[r.reason] || 'Prolongée') : '';
          return `<article class="cartes-res">
            <div class="cartes-res-main">
              <div class="cartes-res-title">${esc(who)}</div>
              <div class="cartes-res-meta">${esc(r.borrower.email)}</div>
              <div class="cartes-res-meta">${esc(r.cardLabel)} · ${esc(period(r))}</div>
              <div class="cartes-res-meta">${esc([extra, rem].filter(Boolean).join(' · '))}</div>
              ${commentBlock('Commentaire', r.comment)}
            </div>
            <div class="cartes-res-actions">
              ${state.board && r.startDate <= state.board.today ? `<button type="button" class="admin-save-btn" data-onclick="cartesManagerClose('return', ${Number(r.id)})">Restituée</button>` : ''}
              <button type="button" class="admin-delete-btn" data-onclick="cartesManagerClose('cancel', ${Number(r.id)})">Annuler</button>
            </div>
          </article>`;
        }).join('')}</div>`;
  }

  async function loadManage() {
    if (!state.board || !state.board.canManage) return;
    const { ok, data } = await api('/manage');
    if (ok) { state.manage = data; renderManage(); }
  }

  async function managerClose(kind, id) {
    const question = kind === 'cancel' ? 'Annuler cette réservation ?' : 'Enregistrer la restitution de la carte ?';
    if (!window.confirm(question)) return;
    const { ok, data } = await post(`/reservations/${Number(id)}/${kind}`);
    if (!ok) { say('cartes-manage-msg', data.error || 'Action impossible.', true); return; }
    say('cartes-manage-msg', '');
    await refresh();
  }

  async function decide(kind, id) {
    const approve = kind === 'approve';
    const note = window.prompt(approve
      ? 'Accepter cette demande de prolongation ?\nCommentaire pour l\'agent (facultatif) :'
      : 'Refuser cette demande de prolongation ? La carte sera libérée.\nMotif du refus pour l\'agent (facultatif) :', '');
    if (note === null) return;
    const { ok, data } = await post(`/manage/reservations/${Number(id)}/${approve ? 'approve' : 'refuse'}`, { note });
    if (!ok) { say('cartes-manage-msg', data.error || 'Action impossible.', true); return; }
    const mailInfo = data.mailStatus === 'sent' ? ' L\'agent a été prévenu par e-mail.' : ' (E-mail à l\'agent non envoyé : prévenez-le directement.)';
    say('cartes-manage-msg', data.message + mailInfo, data.mailStatus !== 'sent');
    await refresh();
  }

  async function addCard() {
    const kind = document.getElementById('cartes-new-kind').value;
    const input = document.getElementById('cartes-new-label');
    const { ok, data } = await post('/manage/cards', { kind, label: input.value });
    if (!ok) { say('cartes-manage-msg', data.error || 'Ajout impossible.', true); return; }
    input.value = '';
    say('cartes-manage-msg', `Carte « ${data.card.label} » ajoutée.`);
    await refresh();
  }

  async function toggleCard(id, active) {
    const response = await fetch(`/api/cards/manage/cards/${Number(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active: !!active }) });
    const data = await readApiJson(response);
    if (!response.ok) { say('cartes-manage-msg', data.error || 'Modification impossible.', true); return; }
    say('cartes-manage-msg', '');
    await refresh();
  }

  async function deleteCard(id) {
    if (!window.confirm('Supprimer définitivement cette carte ?')) return;
    const response = await fetch(`/api/cards/manage/cards/${Number(id)}`, { method: 'DELETE' });
    const data = await readApiJson(response);
    if (!response.ok) { say('cartes-manage-msg', data.error || 'Suppression impossible.', true); return; }
    say('cartes-manage-msg', '');
    await refresh();
  }

  async function runReminders() {
    const { ok, data } = await post('/manage/reminders/run');
    if (!ok) { say('cartes-manage-msg', data.error || 'Envoi impossible.', true); return; }
    const s = data.summary;
    say('cartes-manage-msg', s.sent || s.failed || s.notConfigured
      ? `Rappels : ${s.sent} envoyé(s)${s.failed ? `, ${s.failed} en échec` : ''}${s.notConfigured ? `, ${s.notConfigured} en attente (messagerie non configurée)` : ''}.`
      : 'Aucun rappel à envoyer pour le moment.');
    await loadManage();
  }

  // ------------------------------------------------------------ cycle de vie de l'onglet
  async function refresh() {
    await loadBoard();
    await Promise.all([loadMine(), loadManage()]);
    updateForm();
  }

  // Largeur de la barre de défilement de la page : le tableau pleine largeur en tient compte
  function measureScrollbar() {
    document.documentElement.style.setProperty('--sbw', (window.innerWidth - document.documentElement.clientWidth) + 'px');
  }
  window.addEventListener('resize', measureScrollbar);

  async function open() {
    measureScrollbar();
    try {
      await refresh();
      state.loaded = true;
    } catch (err) {
      const host = document.getElementById('cartes-board');
      if (host) host.innerHTML = `<div class="admin-empty-state">${esc(describeApiError(err, 'Impossible de charger les cartes.'))}</div>`;
    }
  }

  function shiftWeeks(n) {
    if (!state.from) return;
    state.from = addDays(state.from, 7 * n);
    loadBoard();
  }
  function goToday() { state.from = null; loadBoard(); }

  // Déconnexion : plus aucune donnée de l'utilisateur précédent
  function reset() {
    state.from = null; state.board = null; state.mine = []; state.manage = null; state.loaded = false;
    ['cartes-board', 'cartes-mine', 'cartes-history-list', 'cartes-manage-cards', 'cartes-manage-reservations', 'cartes-manage-pending'].forEach((id) => { const el = document.getElementById(id); if (el) el.innerHTML = ''; });
    ['cartes-start', 'cartes-end', 'cartes-comment'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
    say('cartes-msg', ''); say('cartes-manage-msg', '');
    const m = document.getElementById('cartes-manage'); if (m) m.style.display = 'none';
  }

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const panel = document.getElementById('cartes-panel');
      if (state.board && panel && panel.style.display !== 'none' && autoWeeks() !== state.weeks) loadBoard();
    }, 250);
  });

  Object.assign(window, {
    openCartesTab: open,
    resetCartesTab: reset,
    cartesShiftWeeks: shiftWeeks,
    cartesGoToday: goToday,
    cartesPick: pick,
    cartesFormChanged: () => { state.pickedCard = ''; updateForm(); },
    cartesReserve: reserve,
    cartesCancel: (id) => closeReservation('cancel', id),
    cartesReturn: (id) => closeReservation('return', id),
    cartesManagerClose: managerClose,
    cartesDecide: decide,
    cartesAddCard: addCard,
    cartesToggleCard: toggleCard,
    cartesDeleteCard: deleteCard,
    cartesRunReminders: runReminders,
  });
})();
