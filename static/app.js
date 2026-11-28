/* Herboristitie — logique de consultation. Aucune persistance : tout l'état vit en mémoire. */
(function () {
"use strict";
const H = window.HERBO;
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const symById = Object.fromEntries(H.symptoms.map(s => [s.id, s]));
const flagById = Object.fromEntries(H.flags.map(f => [f.id, f]));
const plantById = Object.fromEntries(H.plants.map(p => [p.id, p]));

const state = { selected: new Set(), flags: new Set(), forme: "" };
const EVID = { A: 1.12, B: 1, T: .86 };
const MAX_PREP = 4;

/* ---------- Rendu du sélecteur ---------- */
function chip(s) {
  const on = state.selected.has(s.id);
  return `<button type="button" class="chip" data-sym="${s.id}" aria-pressed="${on}">${esc(s.label)}</button>`;
}

function renderCats() {
  const openIds = new Set([...document.querySelectorAll(".cat[open]")].map(d => d.dataset.cat));
  $("#sym-cats").innerHTML = H.categories.map(c => {
    const list = H.symptoms.filter(s => s.cat === c.id);
    const n = list.filter(s => state.selected.has(s.id)).length;
    return `<details class="cat" data-cat="${c.id}" ${openIds.has(c.id) ? "open" : ""}>
      <summary>${esc(c.label)}${n ? ` <span class="cat-n">${n}</span>` : ""}</summary>
      <div class="chips">${list.map(chip).join("")}</div></details>`;
  }).join("");
}

function renderSearch() {
  const q = norm($("#sym-search").value.trim());
  const box = $("#sym-results");
  if (!q) { box.hidden = true; $("#sym-cats").hidden = false; return; }
  const words = q.split(/\s+/);
  const catLabel = Object.fromEntries(H.categories.map(c => [c.id, c.label]));
  const hits = H.symptoms.filter(s => { const hay = norm(s.label + " " + s.kw + " " + catLabel[s.cat]); return words.every(w => hay.includes(w)); });
  const plantHits = H.plants.filter(p => { const hay = norm(p.nom + " " + p.latin); return words.every(w => hay.includes(w)); });
  box.hidden = false; $("#sym-cats").hidden = true;
  let html = hits.map(chip).join("");
  if (plantHits.length)
    html += `<p class="hint search-plants">Dans l'herbier :</p>` + plantHits.map(p =>
      `<button type="button" class="chip plant-chip" data-fiche="${p.id}">${esc(p.nom)}</button>`).join("");
  box.innerHTML = html || `<p class="hint">Rien ne correspond à « ${esc($("#sym-search").value)} ». Essayez un mot plus simple (fatigue, sommeil, digestion…) ou un nom de plante.</p>`;
}

function renderFlags() {
  $("#flags").innerHTML = H.flags.map(f =>
    `<label><input type="checkbox" value="${f.id}" ${state.flags.has(f.id) ? "checked" : ""}><span>${esc(f.label)}</span></label>`).join("");
}
function updateProfileCount() {
  const n = state.flags.size, el = $("#profile-count");
  el.textContent = n ? `${n} précaution${n > 1 ? "s" : ""} prise${n > 1 ? "s" : ""} en compte` : "Aucune précaution cochée";
  el.classList.toggle("on", n > 0);
}

/* ---------- Calcul ---------- */
// Certains symptômes impliquent une précaution, même si la case n'est pas cochée.
const IMPLIED = { tension: "cardio" };
function activeFlags() {
  const f = new Set(state.flags);
  state.selected.forEach(s => { if (IMPLIED[s]) f.add(IMPLIED[s]); });
  return f;
}
function statusOf(p) {
  // précaution implicite (ex. tension → hypertension) : écarte les contre-indiquées et signale les autres,
  // sauf les plantes dont c'est justement l'indication (olivier pour la tension)
  const flags = activeFlags();
  const no = p.contre.filter(f => flags.has(f));
  const care = p.prudence.filter(f => state.flags.has(f) ||
    (flags.has(f) && !Object.keys(IMPLIED).some(sym => IMPLIED[sym] === f && state.selected.has(sym) && p.sym[sym])));
  return { no, care };
}
function preferredPoso(p) {
  if (state.forme) { const m = p.poso.find(x => x[0] === state.forme); if (m) return m; }
  return p.poso[0];
}

function compute() {
  const sel = [...state.selected];
  const ranked = [], excluded = [];
  for (const p of H.plants) {
    const hits = sel.filter(s => p.sym[s]);
    if (!hits.length) continue;
    if (state.forme && !p.poso.some(x => x[0] === state.forme)) continue;
    const raw = hits.reduce((a, s) => a + p.sym[s], 0);
    const score = raw * (1 + .18 * (hits.length - 1)) * EVID[p.niveau];
    const st = statusOf(p);
    const item = { p, hits, score, ...st };
    (st.no.length ? excluded : ranked).push(item);
  }
  ranked.sort((a, b) => (a.care.length > 0) - (b.care.length > 0) || b.score - a.score);
  return { ranked, excluded, prep: buildPrep(ranked, sel) };
}

/* Association : couverture gloutonne des symptômes, en évitant les cumuls à risque. */
function buildPrep(ranked, sel) {
  // millepertuis, griffonia… : jamais proposés d'office (interactions), seulement listés avec leurs mises en garde
  const auto = ranked.filter(r => r.p.auto !== false);
  const best = Object.fromEntries(sel.map(s => [s, 0]));
  const fl = activeFlags();
  const caps = { serotonine: 1, stimulant: 1, sedatif: 2, fluidifiant: fl.has("anticoag") ? 0 : 1, hypoglycemiant: fl.has("diabete") ? 0 : 2 };
  const used = {}; const chosen = [];
  const pick = (pool, onlyUncovered) => {
    while (chosen.length < MAX_PREP) {
      let top = null, topGain = 0;
      for (const r of pool) {
        if (chosen.includes(r)) continue;
        if (r.p.groupes.some(g => (used[g] || 0) >= caps[g])) continue;
        let gain = 0;
        for (const s of r.hits) {
          if (onlyUncovered && best[s] > 0) continue;
          gain += Math.max(0, r.p.sym[s] - best[s]) * (best[s] === 0 ? 1.6 : 1);
        }
        gain *= EVID[r.p.niveau];
        if (gain > topGain + 1e-9) { topGain = gain; top = r; }
      }
      if (!top || topGain < 1) break;
      chosen.push(top);
      top.hits.forEach(s => { best[s] = Math.max(best[s], top.p.sym[s]); });
      top.p.groupes.forEach(g => { used[g] = (used[g] || 0) + 1; });
    }
  };
  pick(auto.filter(r => !r.care.length), false);          // d'abord les plantes sans réserve
  pick(auto.filter(r => r.care.length), true);            // puis, pour les trous, celles qui demandent un avis
  const uncovered = sel.filter(s => best[s] === 0);
  const risks = Object.entries(H.groupesRisque)
    .filter(([g, d]) => chosen.filter(r => r.p.groupes.includes(g)).length >= d.min).map(([, d]) => d.msg);
  return { chosen, uncovered, risks };
}

/* ---------- Rendu des résultats ---------- */
const leafSvg = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14C2 7 7 2 14 2c0 7-5 12-12 12z" fill="currentColor"/></svg>';
function leaves(n) {
  const lv = H.niveaux[n];
  return `<span class="leaves" title="${esc(lv.label)}" aria-label="Niveau de preuve : ${esc(lv.label)}">${[1, 2, 3].map(i =>
    i <= lv.leaves ? leafSvg : leafSvg.replace("<svg", '<svg class="off"')).join("")}</span>`;
}
const flagNames = (arr) => arr.map(f => flagById[f].label.split(" (")[0].toLowerCase()).join(", ");

function labelCard(r, ctx) {
  const p = r.p, ps = preferredPoso(p);
  const matches = ctx === "consult"
    ? `<div class="matches">${r.hits.sort((a, b) => p.sym[b] - p.sym[a]).map(s =>
        `<span class="tag ${p.sym[s] === 3 ? "strong" : ""}">${esc(symById[s].label)}</span>`).join("")}</div>` : "";
  const care = r.care && r.care.length ? `<div class="matches"><span class="tag warn">Avis conseillé : ${esc(flagNames(r.care))}</span></div>` : "";
  return `<article class="label">
    <div class="label-top"><div><h3>${esc(p.nom)}</h3><div class="latin">${esc(p.latin)}</div></div>${leaves(p.niveau)}</div>
    <div class="label-meta">${esc(p.type)}, ${esc(p.partie.toLowerCase())}</div>
    <p>${esc(p.resume)}</p>
    ${matches}${care}
    <p class="dose"><b>${esc(H.formes[ps[0]].short)}</b> : ${esc(ps[1])}</p>
    <div class="label-actions"><button class="link" data-fiche="${p.id}">Lire la fiche complète</button></div>
  </article>`;
}

function renderResults() {
  const box = $("#results");
  const sel = [...state.selected];
  updateMobileBar();
  if (!sel.length) {
    box.innerHTML = `<div class="empty">
      <h2>Choisissez un ou plusieurs symptômes</h2>
      <p>Sélectionnez à gauche ce que vous ressentez ou ce que vous souhaitez renforcer : énergie, mémoire, libido, sommeil, digestion… Herboristitie propose une association de plantes, explique comment chacune agit et indique la posologie.</p>
      <p>Pensez à renseigner « Votre situation » : grossesse, traitements ou maladies changent les plantes possibles.</p>
      <div class="empty-specimens"><span class="specimen">Panax ginseng</span><span class="specimen">Hericium erinaceus</span><span class="specimen">Valeriana officinalis</span><span class="specimen">Lepidium meyenii</span></div>
    </div>`;
    return;
  }
  const { ranked, excluded, prep } = compute();
  let html = `<div class="res-head"><h2>Votre consultation</h2><button class="ghost" id="btn-reset">Nouvelle consultation</button></div>
    <div class="selected">${sel.map(id => chip(symById[id]).replace('class="chip"', 'class="chip" title="Retirer"')).join("")}</div>`;

  // Bannières de profil
  if (["grossesse", "allaitement"].some(f => state.flags.has(f)))
    html += `<div class="banner alert"><strong>Grossesse ou allaitement</strong>Très peu de plantes ont été évaluées dans cette situation. Ne prenez aucun complément sans l'accord de votre médecin, de votre sage-femme ou de votre pharmacien.</div>`;
  if (state.flags.has("enfant"))
    html += `<div class="banner alert"><strong>Moins de 18 ans</strong>Les posologies affichées sont celles de l'adulte. Pour un enfant ou un adolescent, demandez toujours conseil à un médecin ou un pharmacien.</div>`;

  if (state.selected.has("tension") && !state.flags.has("cardio"))
    html += `<div class="banner warn"><strong>Tension artérielle</strong>Les plantes déconseillées en cas d'hypertension (stimulants, réglisse…) ont été écartées automatiquement.</div>`;

  // Signes d'alerte
  const alerts = sel.map(id => symById[id]).filter(s => s.alert);
  if (alerts.length)
    html += `<div class="banner alert"><strong>Quand consulter</strong><ul>${alerts.map(s => `<li><b>${esc(s.label)}</b> : ${esc(s.alert)}</li>`).join("")}</ul></div>`;

  // Préparation
  if (prep.chosen.length) {
    html += `<section class="prep" aria-labelledby="prep-t">
      <div class="prep-title"><h2 id="prep-t">Association proposée</h2><p>${prep.chosen.length} plante${prep.chosen.length > 1 ? "s" : ""} pour couvrir ${sel.length > 1 ? `vos ${sel.length} symptômes` : "votre symptôme"}</p></div>
      <div class="prep-rows">${prep.chosen.map(r => {
        const p = r.p, ps = preferredPoso(p);
        const forWhat = r.hits.map(s => symById[s].label.split(",")[0]).join(", ");
        return `<div class="prep-row">
          <div><div class="prep-name">${esc(p.nom)}<span class="latin">${esc(p.latin)}</span></div><div class="prep-for">Pour : ${esc(forWhat)}</div></div>
          <p class="prep-dose"><span class="forme">${esc(H.formes[ps[0]].label)}</span> : ${esc(ps[1])}
            <span class="moment">${esc(ps[2] || "")}</span><span class="duree">${esc(p.duree)}</span>
            ${r.care.length ? `<span class="tag warn">Avis conseillé : ${esc(flagNames(r.care))}</span>` : ""}
            <button class="link" data-fiche="${p.id}">Comment elle agit et précautions</button></p>
        </div>`; }).join("")}</div>
      <div class="prep-foot">
        Commencez par une seule plante quelques jours pour vérifier la tolérance, puis ajoutez les suivantes. Respectez les pauses entre deux cures.
        ${prep.uncovered.length ? `<div class="banner warn"><strong>Non couvert par l'association</strong>${esc(prep.uncovered.map(s => symById[s].label).join(" ; "))} : aucune plante de l'herbier ne convient à votre profil et à la forme choisie. Parlez-en à un pharmacien.</div>` : ""}
        ${prep.risks.map(m => `<div class="banner warn"><strong>Association</strong>${esc(m)}</div>`).join("")}
      </div>
      <div class="prep-actions"><button class="primary" id="btn-print">Imprimer la consultation</button></div>
    </section>`;
  } else {
    html += `<div class="banner warn"><strong>Aucune plante compatible</strong>Avec votre profil${state.forme ? " et la forme choisie" : ""}, aucune plante de l'herbier ne convient sans risque pour ces symptômes. Parlez-en à un pharmacien ou à votre médecin.</div>`;
  }

  // Toutes les plantes indiquées
  if (ranked.length) {
    html += `<h2 class="section-title">Toutes les plantes indiquées</h2>
      <p class="hint">Classées par pertinence pour vos symptômes. Les feuilles indiquent le niveau de preuve : 3 pour des études cliniques solides, 1 pour un usage traditionnel.</p>
      <div class="labels">${ranked.slice(0, 12).map(r => labelCard(r, "consult")).join("")}</div>`;
    if (ranked.length > 12)
      html += `<details class="more"><summary>Voir les ${ranked.length - 12} autres plantes moins ciblées</summary>
        <div class="labels">${ranked.slice(12).map(r => labelCard(r, "consult")).join("")}</div></details>`;
  }
  if (excluded.length) {
    html += `<details class="excluded"><summary>${excluded.length} plante${excluded.length > 1 ? "s" : ""} écartée${excluded.length > 1 ? "s" : ""} pour votre situation</summary>
      <ul>${excluded.map(r => `<li><button class="link" data-fiche="${r.p.id}">${esc(r.p.nom)}</button> : contre-indiquée en cas de ${esc(flagNames(r.no))}</li>`).join("")}</ul></details>`;
  }
  box.innerHTML = html;
}

/* ---------- Fiche détaillée ---------- */
function openFiche(id) {
  const p = plantById[id]; if (!p) return;
  const st = statusOf(p);
  const indications = Object.entries(p.sym).sort((a, b) => b[1] - a[1])
    .map(([s, w]) => `<span class="tag ${w === 3 ? "strong" : ""}">${esc(symById[s].label)}</span>`).join("");
  const ciAll = p.contre.map(f => `<span class="tag no">${esc(flagById[f].label)}</span>`).join("");
  const prAll = p.prudence.map(f => `<span class="tag warn">${esc(flagById[f].label)}</span>`).join("");
  $("#sheet-body").innerHTML = `<div class="fiche">
    <div class="sheet-head"><div><h2 id="sheet-title">${esc(p.nom)}</h2><div class="latin">${esc(p.latin)}</div></div>
      <button class="close" data-close aria-label="Fermer la fiche">×</button></div>
    <div class="fiche-meta"><span class="tag">${esc(p.type)}</span><span class="tag">${esc(p.partie)}</span><span class="tag">${leaves(p.niveau)} ${esc(H.niveaux[p.niveau].label)}</span></div>
    ${st.no.length ? `<div class="forbid"><strong>Déconseillée pour vous</strong> : contre-indiquée en cas de ${esc(flagNames(st.no))}.</div>` : ""}
    ${st.care.length ? `<div class="caution"><strong>Demandez conseil avant de la prendre</strong> : ${esc(flagNames(st.care))}.</div>` : ""}
    <h3>En quoi elle est bénéfique</h3><p class="lead">${esc(p.resume)}</p>
    <h3>Sur quoi elle agit</h3><p>${esc(p.action)}</p>
    <div class="cibles" style="margin-top:.6rem">${p.cibles.map(c => `<span class="tag">${esc(c)}</span>`).join("")}</div>
    <h3>Principes actifs</h3><p>${esc(p.actifs)}</p>
    <h3>Posologie (adulte)</h3>
    <table class="poso-table"><tbody>${p.poso.map(x => `<tr><th scope="row">${esc(H.formes[x[0]].label)}</th><td>${esc(x[1])}${x[2] ? `<span class="moment">${esc(x[2])}</span>` : ""}</td></tr>`).join("")}
      <tr><th scope="row">Durée</th><td>${esc(p.duree)}</td></tr></tbody></table>
    <h3>Précautions et interactions</h3><p>${esc(p.precautions)}</p>
    ${ciAll ? `<h3>Contre-indications</h3><div class="ci-list">${ciAll}</div>` : ""}
    ${prAll ? `<h3>Avis d'un professionnel nécessaire si</h3><div class="ci-list">${prAll}</div>` : ""}
    <h3>Indications</h3><div class="ci-list">${indications}</div>
  </div>`;
  const d = $("#sheet"); d.showModal(); d.scrollTop = 0; $(".sheet-inner", d).scrollTop = 0;
}

/* ---------- Herbier ---------- */
const herbState = { q: "", type: "" };
function renderHerbier() {
  const types = [...new Set(H.plants.map(p => p.type))];
  $("#herb-type").innerHTML = [["", "Tout"], ...types.map(t => [t, (H.typesPluriel && H.typesPluriel[t]) || t])].map(([v, l]) =>
    `<button type="button" data-type="${esc(v)}" aria-pressed="${herbState.type === v}">${esc(l)}</button>`).join("");
  const q = norm(herbState.q);
  const list = H.plants.filter(p => (!herbState.type || p.type === herbState.type) &&
      (!q || norm([p.nom, p.latin, p.cibles.join(" "), p.resume, Object.keys(p.sym).map(s => symById[s].label).join(" ")].join(" ")).includes(q)))
    .sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
  $("#herbier-count").textContent = `${list.length} sur ${H.plants.length} plantes, champignons, algues et substances naturelles`;
  $("#herb-list").innerHTML = list.length ? list.map(p => labelCard({ p, ...statusOf(p) }, "herbier")).join("")
    : `<p class="hint">Aucune plante ne correspond à cette recherche.</p>`;
}

/* ---------- Mobile ---------- */
function updateMobileBar() {
  const n = state.selected.size, bar = $("#mobilebar");
  const consult = !$("#view-consult").hidden;
  bar.hidden = !(n && consult);
  $("#mobilebar-text").textContent = `${n} symptôme${n > 1 ? "s" : ""} choisi${n > 1 ? "s" : ""}`;
}

/* Accès mobile : n'existe que lorsque l'application est servie par l'exécutable. */
async function initMobileAccess() {
  if (location.protocol === "file:") return;
  try {
    const r = await fetch("api/info", { cache: "no-store" }); if (!r.ok) return;
    const info = await r.json();
    if (!info.urls || !info.urls.length) return;
    const btn = $("#btn-mobile"); btn.hidden = false;
    btn.addEventListener("click", () => {
      $("#qr-body").innerHTML = info.urls.map(u => `<div class="qr-box"><div class="qr-url">${esc(u)}</div></div>`).join("");
      $("#qr").showModal();
    });
  } catch (e) { /* hors serveur : rien à faire */ }
}

/* ---------- Événements ---------- */
function toggleSym(id) {
  state.selected.has(id) ? state.selected.delete(id) : state.selected.add(id);
  // garder le focus clavier sur le même bouton après le re-rendu
  const a = document.activeElement, zone = a && a.dataset && a.dataset.sym ? (a.closest("#sym-results") ? "#sym-results" : a.closest("#sym-cats") ? "#sym-cats" : null) : null;
  renderCats(); if (!$("#sym-results").hidden) renderSearch(); renderResults();
  if (zone) { const b = $(`${zone} [data-sym="${id}"]`); if (b) b.focus({ preventScroll: true }); }
}

document.addEventListener("click", (e) => {
  const t = e.target.closest("button"); if (!t) {
    if (e.target.tagName === "DIALOG") e.target.close(); // clic sur le fond
    return;
  }
  if (t.dataset.sym) return toggleSym(t.dataset.sym);
  if (t.dataset.fiche) return openFiche(t.dataset.fiche);
  if (t.hasAttribute("data-close")) return t.closest("dialog").close();
  if (t.dataset.view) return showView(t.dataset.view);
  if (t.dataset.type !== undefined && t.closest("#herb-type")) { herbState.type = t.dataset.type; return renderHerbier(); }
  if (t.id === "btn-reset") {
    state.selected.clear(); state.flags.clear(); state.forme = "";
    $("#sym-search").value = ""; document.querySelector('input[name="forme"][value=""]').checked = true;
    renderFlags(); updateProfileCount(); renderSearch(); renderCats(); renderResults(); window.scrollTo({ top: 0 }); return;
  }
  if (t.id === "btn-print") return (window.HerboAndroid ? window.HerboAndroid.print() : window.print());
  if (t.id === "mobilebar-btn") return $("#results").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
});

$("#sym-search").addEventListener("input", renderSearch);
$("#flags").addEventListener("change", (e) => {
  const v = e.target.value; e.target.checked ? state.flags.add(v) : state.flags.delete(v);
  updateProfileCount(); renderResults();
});
$("#formpref").addEventListener("change", (e) => { state.forme = e.target.value; renderResults(); });
$("#herb-search").addEventListener("input", (e) => { herbState.q = e.target.value; renderHerbier(); });

function showView(v) {
  document.querySelectorAll(".tab").forEach(b => b.dataset.view === v ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
  $("#view-consult").hidden = v !== "consult";
  $("#view-herbier").hidden = v !== "herbier";
  if (v === "herbier") renderHerbier();
  updateMobileBar(); window.scrollTo({ top: 0 });
}

/* ---------- Application Android ---------- */
// Bouton « retour » du téléphone : ferme la fiche ouverte, puis revient à la consultation.
window.herboBack = function () {
  const d = document.querySelector("dialog[open]");
  if (d) { d.close(); return true; }
  if (!$("#view-herbier").hidden) { showView("consult"); return true; }
  return false;
};

/* ---------- Démarrage ---------- */
renderCats();
const first = document.querySelector(".cat"); if (first) first.open = true;
renderFlags(); updateProfileCount(); renderResults(); initMobileAccess();

// Web-app publiée en https (GitHub Pages…) : copie locale pour fonctionner hors ligne.
// Jamais sur l'exécutable PC (http) ni dans l'APK (file:), qui n'en ont pas besoin.
if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
})();
