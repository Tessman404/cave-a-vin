/* Cave à vin — application web monopage, sans dépendance. */
"use strict";

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const euros = (v) => v == null ? "—" : new Intl.NumberFormat(I18N.locale, { style: "currency", currency: I18N.devise, maximumFractionDigits: v >= 1000 ? 0 : 2 }).format(v);
const nombre = (v) => new Intl.NumberFormat(I18N.locale).format(v ?? 0);
const dateFr = (d) => d ? new Date(d.length === 10 ? d + "T12:00:00" : d).toLocaleDateString(I18N.locale, { day: "numeric", month: "short", year: "numeric" }) : "";
const aujourdhui = () => new Date().toISOString().slice(0, 10);
const pluriel = (n, mot, motPluriel) => `${nombre(n)} ${n > 1 ? (motPluriel || mot + "s") : mot}`;
const COULEURS_CSS = ["rouge", "blanc", "rose", "effervescent", "liquoreux", "autre"];
const TYPES_BOISSON = { vin: "Vin", biere: "Bière", spiritueux: "Spiritueux" };
const estBiere = (v) => v.type_boisson === "biere";
const estSpiritueux = (v) => v.type_boisson === "spiritueux";
const estVin = (v) => !estBiere(v) && !estSpiritueux(v);
// signes typographiques (jamais d'émoji : ils s'affichent en couleur sur iPhone)
const ICONES_STATUT = { trop_jeune: "◷", a_boire: "✓", apogee: "★", declin: "↘\uFE0E", urgent: "!", depasse: "✕", inconnu: "?" };

let REF = null;          // référentiel (couleurs, statuts, plats, autocomplétion…)
let CAPACITES = null;    // détourage, fonds, IA disponibles
let ajout = null;        // ajout en cours : { champs, code_barre, brouillon, fond, source }
let boutonADeplacer = null;  // bouteille en cours de déplacement : conservée d'une cave à l'autre (onglets)
let serieADeplacer = [];  // les bouteilles suivantes du même vin, rangées à la suite (un carton de 6…)
let rangement = null;    // case du plan où ranger le vin en cours d'ajout : { cave_id, cave_nom, rangee, colonne }
// le tri choisi dans « Mes vins » est mémorisé sur l'appareil
const TRI_MEMO = (() => { try { return localStorage.getItem("tessvine-tri") || "nom"; } catch { return "nom"; } })();
const FILTRES_VIDES = { q: "", type_boisson: "", couleur: "", statut: "", ddm: "", cave_id: "", region: "", millesime: "", stock: "1" };
let filtresVins = { ...FILTRES_VIDES, tri: TRI_MEMO };

/* ------------------------------------------------------------------ API */

const cleAPI = {
  lire() { try { return localStorage.getItem("cave-api-key") || ""; } catch { return ""; } },
  ecrire(v) { try { v ? localStorage.setItem("cave-api-key", v) : localStorage.removeItem("cave-api-key"); } catch { /* navigation privée */ } },
};

async function api(methode, chemin, corps, brut) {
  const entetes = {};
  const cle = cleAPI.lire();
  if (cle) entetes["X-API-Key"] = cle;
  let body;
  if (brut !== undefined) { body = brut; entetes["Content-Type"] = "text/plain; charset=utf-8"; }
  else if (corps !== undefined) { body = JSON.stringify(corps); entetes["Content-Type"] = "application/json"; }
  const rep = await fetch("api/" + chemin, { method: methode, headers: entetes, body });
  if (rep.status === 401) {
    const saisie = prompt(I18N.t("Cette cave est protégée par une clé d'API. Saisissez-la :"));
    if (saisie) { cleAPI.ecrire(saisie.trim()); return api(methode, chemin, corps, brut); }
  }
  const type = rep.headers.get("Content-Type") || "";
  const data = type.includes("json") ? await rep.json() : await rep.text();
  if (!rep.ok) throw new Error((data && data.erreur) || `Erreur ${rep.status}`);
  return data;
}

const avecCle = (url) => { const c = cleAPI.lire(); return c ? url + (url.includes("?") ? "&" : "?") + "cle=" + encodeURIComponent(c) : url; };
const urlPhoto = (vin) => avecCle(`api/vins/${vin.id}/photo?v=${encodeURIComponent(vin.updated_at || "")}`);
const urlVerso = (vin) => avecCle(`api/vins/${vin.id}/photo?face=verso&v=${encodeURIComponent(vin.updated_at || "")}`);

/* ------------------------------------------------------------------ petits composants */

function toast(message, erreur = false, duree, action) {
  const t = $("#toast");
  t.textContent = message;
  if (action) {
    // un bouton dans le message (« Annuler ») : le message reste un peu plus longtemps
    const b = document.createElement("button");
    b.type = "button";
    b.className = "toast-action";
    b.textContent = I18N.langue === "en" && action.libelle === "Annuler" ? "Undo" : action.libelle;
    b.onclick = () => { clearTimeout(toast.minuteur); t.className = ""; action.faire(); };
    t.append(" ", b);
  }
  // au premier plan, même au-dessus d'une fenêtre ouverte (sinon le message d'erreur reste caché derrière)
  if (t.showPopover) {
    try {
      if (!t.hasAttribute("popover")) t.setAttribute("popover", "manual");
      if (t.matches(":popover-open")) t.hidePopover();
      t.showPopover();
    } catch { /* navigateur ancien : le message reste sous la fenêtre */ }
  }
  t.className = "visible" + (erreur ? " erreur" : "") + (action ? " avec-action" : "");
  clearTimeout(toast.minuteur);
  toast.minuteur = setTimeout(() => (t.className = ""), duree || (action ? 8000 : erreur ? 5000 : 2500));
}

const pastille = (couleur) => `<span class="pastille ${esc(couleur)}" title="${esc(REF.couleurs[couleur] || couleur)}"></span>`;
const badgeStatut = (s) => `<span class="statut ${esc(s)}"><span aria-hidden="true">${ICONES_STATUT[s] || ""}</span>${esc(REF.statuts[s] || s)}</span>`;
const badgeBiere = () => `<span class="statut type-biere">Bière</span>`;
const badgeSpiritueux = () => `<span class="statut type-spiritueux">Spiritueux</span>`;
const dateLimite = (v) => v.date_limite ? `<time datetime="${esc(v.date_limite)}">${esc(dateFr(v.date_limite))}</time>` : "";
const etoiles = (n) => n == null ? "" : `<span class="etoiles" title="${n} / 5">${"★".repeat(Math.round(n))}${"☆".repeat(5 - Math.round(n))}</span>`;
const titreVin = (v) => `${esc(v.nom)}${v.millesime ? " " + esc(v.millesime) : ""}`;
// l'appellation d'abord : c'est elle qu'on cherche du regard (Fitou, Chablis…), le domaine ensuite
const sousTitre = (v) => [...new Set([v.appellation, v.domaine, v.region].filter(Boolean))].map(esc).join(" · ");

/** Icône du jeu de symboles d'index.html. */
const ic = (nom) => `<svg class="ic" aria-hidden="true"><use href="#i-${nom}"/></svg>`;

/** Bouteille dessinée (bouteilles.js) : forme, verre et étiquette selon le vin. Accepte aussi une simple couleur. */
function bouteilleSVG(vin, taille = "mini") {
  const v = typeof vin === "string" ? { couleur: vin, nom: "" } : vin;
  return Bouteilles.debout(v, taille).replace("<svg ", '<svg aria-hidden="true" ');
}

/** Vignette d'un vin : sa photo si elle existe, sinon sa bouteille dessinée. */
const vignetteVin = (v, taille = "mini", alt = "") => v.a_photo
  ? `<img src="${urlPhoto({ id: v.vin_id || v.id, updated_at: v.updated_at })}" alt="${esc(alt)}" loading="lazy">` : bouteilleSVG(v, taille);

/** En-tête de page : surtitre, titre et actions. */
const enTete = (surtitre, titre, actions = "") => `<div class="entete"><div>${surtitre ? `<span class="surtitre">${surtitre}</span>` : ""}<h1>${titre}</h1></div>${actions ? `<div class="actions">${actions}</div>` : ""}</div>`;
const lienRetour = (href, texte) => `<a class="retour" href="${href}">${ic("retour")}${esc(texte)}</a>`;
const positionCase = (b) => {
  if (!b.rangee) return "";
  const { p, etage } = adresse(b.rangee);
  return `${LETTRE_RANG(etage)}${b.colonne}${p > 1 ? (p === 2 ? " · derrière" : ` · rang ${p}`) : ""}`;
};

/** Couleurs de vin prévues pour un casier (#26) : cases à cocher ; toutes cochées = tous les vins. */
function champCouleurs(selection) {
  const choisies = (selection || "").split(",").filter(Boolean);
  return `<fieldset class="large champ-couleurs"><legend>Vins prévus pour ce casier</legend>
    <div class="puces">${Object.entries(REF.couleurs).map(([k, l]) => `<label class="puce-couleur"><input type="checkbox" name="couleurs" value="${esc(k)}"${!choisies.length || choisies.includes(k) ? " checked" : ""}>
      <span class="pastille ${esc(k)}"></span>${esc(l)}</label>`).join("")}</div>
    <p class="muted petit-texte">Un frigo réglé pour les blancs ? Décochez les rouges : Tessvine ne proposera plus d'y ranger un rouge. Vous pourrez toujours le faire vous-même.</p></fieldset>`;
}
const couleursCochees = (form) => $$("[name=couleurs]:checked", form).map((x) => x.value);
/** Texte court des couleurs d'un casier, ou "" s'il accepte tous les vins. */
const texteCouleurs = (k) => (k.couleurs || "").split(",").filter(Boolean).map((c) => REF.couleurs[c] || c).join(", ");
const couleurPrevue = (k, couleur) => !k.couleurs || k.couleurs.split(",").includes(couleur);

function options(dict, selection, vide) {
  return (vide !== undefined ? `<option value="">${esc(vide)}</option>` : "") +
    Object.entries(dict).map(([k, v]) => `<option value="${esc(k)}"${String(k) === String(selection ?? "") ? " selected" : ""}>${esc(v)}</option>`).join("");
}

function datalist(id, valeurs) {
  return `<datalist id="${id}">${(valeurs || []).map((v) => `<option value="${esc(v)}">`).join("")}</datalist>`;
}

/** Barres horizontales étiquetées : le texte porte l'identité, la couleur la renforce. */
function barres(lignes, { couleur = false, statut = false, lien } = {}) {
  if (!lignes.length) return `<p class="muted">Aucune donnée.</p>`;
  const max = Math.max(...lignes.map((l) => l.bouteilles), 1);
  return `<div class="barres">${lignes.map((l) => {
    const fond = couleur ? `background: var(--c-${COULEURS_CSS.includes(l.cle) ? l.cle : "autre"})`
      : statut ? `background: var(--s-${esc(l.cle)}, var(--accent))` : "";
    const nom = `${couleur ? pastille(l.cle) : ""}<span class="tronque">${esc(l.label)}</span>`;
    const cible = lien && lien(l);
    return `<div class="barre-ligne${cible ? " cliquable" : ""}" title="${esc(l.label)} : ${pluriel(l.bouteilles, "bouteille")}"${cible ? ` ${cible}` : ""}>
      <span class="nom">${nom}</span>
      <div class="piste"><div class="remplie" style="width:${(100 * l.bouteilles / max).toFixed(1)}%;${fond}"></div></div>
      <span class="nombre">${nombre(l.bouteilles)}</span></div>`;
  }).join("")}</div>`;
}

function histogramme(lignes, { lien } = {}) {
  const valides = lignes.filter((l) => l.cle !== "—");
  if (!valides.length) return `<p class="muted">Aucun millésime renseigné.</p>`;
  const max = Math.max(...valides.map((l) => l.bouteilles));
  const pas = Math.ceil(valides.length / 10);
  return `<div class="histogramme" role="img" aria-label="Bouteilles par millésime">${valides.map((l) =>
    `<div class="col${lien ? " cliquable" : ""}" title="${esc(l.label)} : ${pluriel(l.bouteilles, "bouteille")}"${lien ? ` ${lien(l)}` : ""}><div style="height:${(100 * l.bouteilles / max).toFixed(1)}%"></div></div>`).join("")}</div>
    <div class="axe-x">${valides.map((l, i) => `<span>${i % pas === 0 ? esc(String(l.label).slice(-2) === String(l.label) ? l.label : "’" + String(l.label).slice(-2)) : ""}</span>`).join("")}</div>`;
}

/* ------------------------------------------------------------------ dialogues */

function dialogue(html, { onSubmit, large } = {}) {
  const d = $("#dialogue");
  d.innerHTML = `<form method="dialog"><button type="button" class="fermer-dialogue" data-fermer aria-label="Fermer" title="Fermer">${ic("fermer")}</button>${html}</form>`;
  d.style.width = large ? "min(760px, calc(100% - 32px))" : "";
  const form = $("form", d);
  $$("[data-fermer]", d).forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); d.close(); }));
  if (onSubmit) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const bouton = $("button[type=submit]", form);
      if (bouton) bouton.disabled = true;
      try {
        await onSubmit(Object.fromEntries(new FormData(form)), form);
        d.close();
      } catch (err) {
        toast(err.message, true);
      } finally {
        if (bouton) bouton.disabled = false;
      }
    });
  }
  d.showModal();
  return d;
}

/** Question avec plusieurs réponses ; renvoie la clé choisie, ou null si on annule. */
function choisir(message, reponses) {
  return new Promise((resolve) => {
    let choix = null;
    const d = dialogue(`<p style="white-space:pre-line">${esc(message)}</p><div class="actions choix-multiple">
      <button class="bouton" data-fermer>Annuler</button>
      ${reponses.map((r) => `<button type="button" class="bouton${r.primaire ? " primaire" : ""}" data-choix="${esc(r.cle)}">${esc(r.libelle)}</button>`).join("")}</div>`);
    $$("[data-choix]", d).forEach((b) => (b.onclick = () => { choix = b.dataset.choix; d.close(); }));
    const fin = () => { if (d.open) return; d.removeEventListener("close", fin); setTimeout(() => resolve(choix)); };
    d.addEventListener("close", fin);
  });
}

function confirmer(message, libelle = "Confirmer") {
  // la réponse n'est donnée qu'une fois la fenêtre fermée : la suite peut ouvrir sa propre fenêtre sans conflit
  return new Promise((resolve) => {
    let ok = false;
    const d = dialogue(`<p style="white-space:pre-line">${esc(message)}</p><div class="actions">
      <button class="bouton" data-fermer>Annuler</button>
      <button class="bouton primaire" type="submit">${esc(libelle)}</button></div>`, { onSubmit: () => { ok = true; } });
    // la fenêtre précédente, fermée juste avant, envoie son signal « close » un peu plus tard : on l'ignore tant que
    // cette question est encore affichée (sinon elle se résoudrait toute seule en « Annuler »)
    const fin = () => {
      if (d.open) return;
      d.removeEventListener("close", fin);
      setTimeout(() => resolve(ok));
    };
    d.addEventListener("close", fin);
  });
}

function champEtoiles(nom = "note", valeur = null) {
  const v = valeur == null || valeur === "" ? "" : Math.round(valeur);
  return `<label>Note</label><input type="hidden" name="${nom}" value="${v}">
    <div class="notes-etoiles" data-etoiles>${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-n="${n}" aria-label="${n} sur 5"${v !== "" && n <= v ? ' class="on"' : ""}>★</button>`).join("")}</div>`;
}

/** Cellule « Note » d'un historique : une sortie peut être notée (ou sa note corrigée) après coup. */
const celluleNote = (m) => m.type === "sortie" && m.id
  ? `${etoiles(m.note)} <button type="button" class="lien-noter" data-noter="${m.id}">${ic("crayon")}${m.note == null ? "Noter" : "Modifier"}</button>`
  : etoiles(m.note);

function activerNoter(zone, mouvements, apres) {
  zone.addEventListener("click", (e) => {
    const b = e.target.closest("[data-noter]");
    const m = b && mouvements().find((x) => String(x.id) === b.dataset.noter);
    if (m) dialogueNoter(m, apres);
  });
}

function dialogueNoter(m, apres) {
  const d = dialogue(`<span class="surtitre">Dégustation</span><h2>${esc(m.vin_nom)}${m.millesime ? " " + m.millesime : ""}</h2>
    <p class="muted">Sortie du ${dateFr(m.date)}</p>
    <div class="form">
      <div class="large">${champEtoiles("note", m.note)}</div>
      <label class="large">Commentaire de dégustation<textarea name="commentaire" placeholder="Robe, nez, bouche, accord du jour…">${esc(m.commentaire || "")}</textarea></label>
    </div>
    <div class="actions"><button class="bouton" data-fermer>Annuler</button><button class="bouton primaire" type="submit">Enregistrer</button></div>`, {
    onSubmit: async (data) => {
      await api("PUT", `mouvements/${m.id}`, data);
      toast("Note enregistrée");
      apres && apres();
    },
  });
  activerEtoiles($("form", d));
}

function activerEtoiles(form) {
  const zone = $("[data-etoiles]", form);
  if (!zone) return;
  const champ = zone.previousElementSibling;
  zone.addEventListener("click", (e) => {
    const n = e.target.dataset.n;
    if (!n) return;
    champ.value = champ.value === n ? "" : n;
    $$("button", zone).forEach((b) => b.classList.toggle("on", +b.dataset.n <= +champ.value));
  });
}

async function dialogueSortie(vin, bouteilleId, apres) {
  // un vin réservé pour une occasion : on demande confirmation en rappelant la note
  if (vin.note_perso === undefined) {
    const complet = await api("GET", `vins/${vin.id}`).catch(() => ({}));
    vin = { ...vin, note_perso: complet.note_perso || "", note_date: complet.note_date || "" };
  }
  let effacerNote = false;
  if (vin.note_perso) {
    const choix = await choisir(`Êtes-vous sûr de vouloir consommer ce vin ?\n\n📌 ${vin.note_perso}${vin.note_date ? ` (${dateFr(vin.note_date)})` : ""}`,
      [{ cle: "effacer", libelle: "Oui, et effacer la note", primaire: true }, { cle: "garder", libelle: "Oui, garder la note" }]);
    if (!choix) return;
    effacerNote = choix === "effacer";
  }
  // où est la bouteille ? le plan des casiers qui contiennent ce vin, la bouteille à prendre clignote
  const ou = bouteilleId ? null : await planSortie(vin).catch(() => null);
  const d = dialogue(`<span class="surtitre">Déguster / sortir</span><h2>${titreVin(vin)}</h2>
    ${ou ? ou.html : ""}
    <div class="form">
      ${bouteilleId ? "" : `<label>Nombre de bouteilles<input type="number" name="quantite" min="1" max="${vin.stock}" value="1" required></label>`}
      <label>Raison<select name="raison">${options(REF.raisons_sortie, "bue")}</select></label>
      <label>Date<input type="date" name="date" value="${aujourdhui()}"></label>
      <div class="large">${champEtoiles()}</div>
      <label class="large">Commentaire de dégustation<textarea name="commentaire" placeholder="Robe, nez, bouche, accord du jour…"></textarea></label>
    </div>
    <div class="actions"><button class="bouton" data-fermer>Annuler</button><button class="bouton primaire" type="submit">Valider la sortie</button></div>`,
  {
    large: !!ou,
    onSubmit: async (data) => {
      if (bouteilleId) data.bouteille_id = bouteilleId;
      else if (ou?.choisie() && +data.quantite === 1) data.bouteille_id = ou.choisie();
      if (effacerNote) data.effacer_note = true;
      const r = await api("POST", `vins/${vin.id}/sortie`, data);
      toast(`${+data.quantite > 1 ? "Bouteilles sorties" : "Bouteille sortie"}, santé !`, false, null, r.mouvement_id ? {
        libelle: "Annuler",
        faire: async () => {
          try { await api("POST", `mouvements/${r.mouvement_id}/annuler`); toast("Sortie annulée : la bouteille est revenue à sa place"); }
          catch (err) { toast(err.message, true); }
          apres && apres();
        },
      } : null);
      apres && apres();
    },
  });
  activerEtoiles($("form", d));
  ou?.activer(d);
}

/** Plan de sortie : les casiers où se trouve ce vin. Ses bouteilles brillent, celle qui sera sortie clignote ;
 *  toucher une autre de ses bouteilles la choisit. Rien si aucune bouteille n'est rangée sur un plan. */
async function planSortie(vin, aide = null) {
  const v = vin.bouteilles ? vin : await api("GET", `vins/${vin.id}`);
  const placees = v.bouteilles.filter((b) => b.cave_id && b.rangee);
  const enVrac = v.bouteilles.filter((b) => b.cave_id && !b.rangee);
  if (!placees.length) return null;
  const racines = [...new Set(placees.map((b) => b.cave_racine))];
  const caves = await Promise.all(racines.map((id) => api("GET", `caves/${id}`)));
  const ids = new Set(placees.map((b) => b.id));
  // même ordre que le serveur quand on ne choisit rien : bouteilles non rangées d'abord, puis la plus récente
  let choisie = v.bouteilles.some((b) => !b.rangee) ? null : Math.max(...placees.map((b) => b.id));
  const blocs = caves.flatMap((c) => [c, ...c.etageres]
    .filter((k) => k.bouteilles.some((b) => ids.has(b.id)))
    .map((k) => {
      const ici = placees.filter((b) => b.cave_id === k.id).map((b) => positionCase(b)).join(", ");
      const nomCave = k.parent_id ? `${esc(c.nom)} · ${esc(nomCasier(k))}` : (c.etageres.length ? `${esc(c.nom)} · ${esc(nomCasier(k))}` : esc(c.nom));
      return `<div class="sortie-casier"><p class="sortie-lieu">${ic("cave")} <b>${nomCave}</b> <span class="muted">${ici}</span></p>
        <div class="plan-conteneur">${dessinerCasier(k)}</div></div>`;
    }));
  const html = `<div class="sortie-plan">${blocs.join("")}
    ${enVrac.length ? `<p class="muted sortie-vrac">+ ${enVrac.length} en vrac dans ${[...new Set(enVrac.map((b) => esc(b.cave_nom)))].join(", ")}</p>` : ""}
    <p class="muted sortie-aide">${aide ? aide(choisie, placees.length) : choisie === null ? "Touchez sur le plan la bouteille que vous prenez (sinon, c'est une bouteille non rangée qui sera sortie)."
      : placees.length > 1 ? "La bouteille qui clignote est celle qui sera sortie : touchez-en une autre de ce vin pour changer." : "La bouteille qui clignote est celle à sortir."}</p></div>`;
  const marquer = (d) => $$(".sortie-plan .case-cave.pleine", d).forEach((el) => {
    const b = +el.dataset.b;
    el.classList.toggle("trouvee", ids.has(b));
    el.classList.toggle("estompee", !ids.has(b));
    el.classList.toggle("surligne", b === choisie);
    el.disabled = !ids.has(b);
  });
  return {
    html,
    choisie: () => choisie,
    activer(d) {
      marquer(d);
      $$(".sortie-plan .case-cave:not(.pleine)", d).forEach((el) => { el.disabled = true; });
      $(".sortie-plan", d).addEventListener("click", (e) => {
        const el = e.target.closest(".case-cave.trouvee");
        if (!el) return;
        e.preventDefault();
        choisie = +el.dataset.b;
        const q = $("input[name=quantite]", d);
        if (q) q.value = 1;
        marquer(d);
      });
      const q = $("input[name=quantite]", d);
      if (q) q.addEventListener("input", () => { if (+q.value > 1) { choisie = null; marquer(d); } });
      // la bouteille à sortir visible dans son casier
      requestAnimationFrame(() => $(".sortie-plan .surligne", d)?.scrollIntoView({ block: "nearest", inline: "center" }));
    },
  };
}

/** « Déplacer » depuis la fiche d'un vin : on choisit la bouteille sur le plan (ou toutes), puis le plan de cave
 *  s'ouvre en mode déplacement ; les onglets des caves permettent de l'emmener dans une autre cave. */
async function dialogueDeplacer(vin) {
  const v = vin.bouteilles ? vin : await api("GET", `vins/${vin.id}`);
  const bouteilles = v.bouteilles.map((b) => ({ ...b, nom: v.nom, millesime: v.millesime, vin_id: v.id }));
  if (!bouteilles.length) return;
  const caves = bouteilles.some((b) => b.cave_id) ? null : await api("GET", "caves");
  const partir = (b, suite = []) => {
    boutonADeplacer = b;
    serieADeplacer = suite;
    const cible = b.cave_racine || b.cave_id || caves?.find((c) => !c.parent_id)?.id;
    if (!cible) { toast("Créez d'abord une cave dans le plan de cave", true); return; }
    location.hash = `#/caves/${cible}`;
  };
  if (bouteilles.length === 1) { partir(bouteilles[0]); return; }
  const ou = await planSortie(v, (choisie, n) => choisie === null
    ? "Touchez sur le plan la bouteille à déplacer."
    : `La bouteille qui clignote est celle qui sera déplacée${n > 1 ? " : touchez-en une autre pour changer" : ""}.`).catch(() => null);
  const d = dialogue(`<span class="surtitre">Déplacer</span><h2>${titreVin(v)}</h2>
    ${ou ? ou.html : `<p class="muted">${pluriel(bouteilles.length, "bouteille")} de ce vin, sans emplacement sur un plan.</p>`}
    <p class="muted petit-texte">Le plan de cave s'ouvre ensuite : touchez la nouvelle place, ou ouvrez une autre cave avec les onglets.</p>
    <div class="actions">
      ${ou ? `<button type="button" class="bouton primaire" id="dep-une">${ic("deplacer")} Déplacer cette bouteille</button>` : ""}
      <button type="button" class="bouton${ou ? "" : " primaire"}" id="dep-toutes">Déplacer les ${bouteilles.length} bouteilles</button>
      <button type="button" class="bouton discret" data-fermer>Annuler</button>
    </div>`, { large: !!ou });
  ou?.activer(d);
  if (ou && ou.choisie() === null) $(".sortie-plan .case-cave.trouvee", d)?.click();  // une bouteille du plan choisie d'office
  const parId = new Map(bouteilles.map((b) => [b.id, b]));
  $("#dep-une", d)?.addEventListener("click", () => {
    const b = parId.get(ou.choisie());
    if (!b) { toast("Touchez d'abord sur le plan la bouteille à déplacer", true); return; }
    d.close(); partir(b);
  });
  $("#dep-toutes", d).addEventListener("click", () => {
    // celles du plan d'abord (dans l'ordre affiché), puis les autres
    const tri = [...bouteilles].sort((a, b) => (!a.rangee) - (!b.rangee));
    d.close(); partir(tri[0], tri.slice(1));
  });
}

function champsLotBiere(creation = false) {
  const reserve = creation ? ' data-boisson="biere"' : "";
  return `<label${reserve}>Numéro de lot (facultatif)<input name="lot_biere"></label>
    <label${reserve}>DDM du lot (facultative)<input type="date" name="ddm_lot"></label>
    <p class="muted petit-texte large"${reserve}>Sans DDM de lot, la DDM de référence s’applique si elle est renseignée.</p>`;
}

function normaliserLotBiere(data) {
  if ("lot_biere" in data) data.lot_biere = data.lot_biere.trim();
  if ("ddm_lot" in data) data.ddm_lot = data.ddm_lot || null;
}

async function dialogueEntree(vin, apres) {
  const caves = await api("GET", "caves");
  const place = rangement;
  const biere = estBiere(vin);
  dialogue(`<span class="surtitre">${biere ? "Ajouter un lot" : "Ajouter des bouteilles"}</span><h2>${titreVin(vin)}</h2>
    <div class="form">
      <label>Nombre de bouteilles<input type="number" name="quantite" min="1" max="500" value="1" required></label>
      <label>Raison<select name="raison">${options(REF.raisons_entree, "achat")}</select></label>
      ${biere ? champsLotBiere() : ""}
      ${place ? `<p class="large" style="margin:0">Emplacement ${positionCase(place)} de <b>${esc(place.cave_nom)}</b> (les bouteilles suivantes dans les cases libres)</p>`
        : `<label>Ranger dans<select name="cave_id"><option value="">Non rangées</option>${caves.filter((c) => !c.parent_id).map((c) =>
        `<option value="${c.id}" data-libre="${c.capacite ? c.capacite - c.bouteilles : ""}">${esc(c.nom)}${c.capacite ? ` (${c.capacite - c.bouteilles} place(s) libre(s))` : ""}</option>`).join("")}</select></label>
        <div class="large choix-emplacements"></div>`}
      <label>Date<input type="date" name="date" value="${aujourdhui()}"></label>
      <label class="large">Commentaire<input name="commentaire" placeholder="Caviste, salon, prix payé…"></label>
    </div>
    <div class="actions"><button class="bouton" data-fermer>Annuler</button><button class="bouton primaire" type="submit">Ajouter</button></div>`,
  {
    large: true,
    onSubmit: async (data) => {
      if (place) Object.assign(data, { cave_id: place.cave_id, rangee: place.rangee, colonne: place.colonne });
      else if (choixEntree) data.emplacements = choixEntree.valeur();
      if (biere) normaliserLotBiere(data);
      await api("POST", `vins/${vin.id}/entree`, data);
      toast(place || data.emplacements?.length ? "Bouteilles rangées dans le plan" : "Bouteilles ajoutées");
      apres && apres();
    },
  });
  const d = $("#dialogue");
  const choixEntree = place ? null : selecteurEmplacements($("select[name=cave_id]", d), $(".choix-emplacements", d),
    { quantite: () => $("input[name=quantite]", d).value, couleur: () => vin.couleur });
  if (choixEntree) $("input[name=quantite]", d).addEventListener("input", choixEntree.rafraichir);
}

/* ------------------------------------------------------------------ pages */

/** Température et humidité : aperçu global à l'accueil, mesures propres à la cave sur le plan. */
function climatBandeau(climat, global = false) {
  if (!climat || !climat.configure) return "";
  const mesure = (m, unite, icone, titre) => {
    if (!m) return "";
    if (m.erreur) return `<div class="mesure-climat indisponible" title="${esc(m.erreur)}">${ic(icone)}<span><b>—</b><small>${titre} : capteur indisponible</small></span></div>`;
    const u = esc(m.unite || unite);
    const ideal = `idéal ${esc(m.min ?? "?")}–${esc(m.max ?? "?")} ${u}`;
    return `<div class="mesure-climat${m.alerte ? " alerte" : ""}" title="${titre} de la cave · ${ideal}">${ic(icone)}<span><b>${nombre(m.valeur)}<i>${u}</i></b>
      ${global ? "" : `<small>${titre}</small>`}<small>${m.alerte ? `⚠ trop ${m.alerte === "haute" ? (unite === "%" ? "humide" : "chaude") : (unite === "%" ? "sèche" : "froide")} · ${ideal}` : ideal}</small></span></div>`;
  };
  const mesures = `${mesure(climat.temperature, "°C", "thermometre", "Température")}${mesure(climat.humidite, "%", "goutte", "Humidité")}`;
  return global
    ? `<a class="climat-bandeau" href="#/reglages" aria-label="Climat par défaut">${mesures}</a>`
    : `<div class="climat-bandeau">${mesures}</div>`;
}

function choixCapteur(capteurs, nom, type, selection) {
  const liste = capteurs.filter((c) => c.type === type);
  if (!liste.length) return `<input name="${nom}" value="${esc(selection)}" placeholder="sensor.cave_${type === "temperature" ? "temperature" : "humidite"}">`;
  return `<select name="${nom}"><option value="">— Aucun —</option>${liste.map((c) =>
    `<option value="${esc(c.entity_id)}"${c.entity_id === selection ? " selected" : ""} translate="no">${esc(c.nom)} (${esc(c.etat)} ${esc(c.unite)})</option>`).join("")}
    ${selection && !liste.some((c) => c.entity_id === selection) ? `<option selected value="${esc(selection)}" translate="no">${esc(selection)}</option>` : ""}</select>`;
}

/** Le casier vivant : une alvéole par bouteille, colorée selon le vin. */
function casierVivant(s, climat) {
  const MAX = 96;
  const pastilles = [];
  s.par_couleur.forEach((l) => {
    const c = COULEURS_CSS.includes(l.cle) ? l.cle : "autre";
    for (let i = 0; i < l.bouteilles; i++) pastilles.push(c);
  });
  const montrees = pastilles.slice(0, MAX);
  const colonnes = Math.min(12, Math.max(6, Math.ceil(Math.sqrt(montrees.length * 1.6))));
  const rangs = Math.max(2, Math.ceil(montrees.length / colonnes));
  const vides = rangs * colonnes - montrees.length;
  const legende = s.par_couleur.filter((l) => l.bouteilles).map((l) => `${nombre(l.bouteilles)} ${esc(String(l.label).toLowerCase())}`).join(", ");
  return `<section class="casier" aria-label="Votre cave : ${pluriel(s.bouteilles, "bouteille")}, dont ${legende}">
    <div>
      <span class="surtitre">${esc(REF.nom_cave || "Tessvine")}</span>
      <div class="total">${nombre(s.bouteilles)}</div>
      <div class="sous-total">${s.bouteilles > 1 ? "bouteilles dans votre cave" : "bouteille dans votre cave"}</div>
      ${climat?.configure ? `<p class="climat-defaut">Climat par défaut</p>${climatBandeau(climat, true)}` : ""}
      <div class="chiffres">
        <div><strong>${nombre(s.references)}</strong><span>${s.references > 1 ? "références" : "référence"}</span></div>
        <div title="${s.valeur_max > s.valeur_min ? `Entre ${euros(s.valeur_min)} et ${euros(s.valeur_max)} selon le marché` : "Valeur de marché indicative, estimée par l'IA"}"><strong>${euros(s.valeur)}</strong><span>valeur estimée</span></div>
        ${s.valeur_payee ? `<div title="${s.sans_prix_achat ? `${pluriel(s.sans_prix_achat, "bouteille")} sans prix d'achat renseigné` : "Prix d'achat de toutes les bouteilles"}"><strong>${euros(s.valeur_payee)}</strong><span>payé${s.sans_prix_achat ? " (prix connus)" : ""}</span></div>` : ""}
        <div><strong>${nombre(s.bues_annee)}</strong><span>${s.bues_annee > 1 ? "bues" : "bue"} en ${s.annee}</span></div>
        ${s.sans_emplacement ? `<a class="a-ranger" href="#/caves?ranger=1" title="Bouteilles sans emplacement sur le plan"><strong>${nombre(s.sans_emplacement)}</strong><span>à ranger ›</span></a>` : ""}
      </div>
      ${(s.filtres || []).filter((f) => f.a_changer).map((f) => `<div class="alerte-place alerte-filtre" role="status">
          <div><b>${ic("filtre")} Filtre à charbon · ${esc(f.nom)}</b>
            <span>${f.jours == null ? "Date du dernier remplacement à renseigner" : f.jours < 0 ? `À changer depuis ${pluriel(-f.jours, "jour")}` : f.jours === 0 ? "À changer aujourd'hui" : `À changer dans ${pluriel(f.jours, "jour")} (${dateFr(f.echeance)})`}</span></div>
          <div class="actions">${f.jours == null ? `<button type="button" class="bouton petit" data-filtre-regler="${f.cave_id}">Renseigner</button>`
            : `<button type="button" class="bouton petit" data-filtre-change="${f.cave_id}">Filtre remplacé</button>`}</div></div>`).join("")}
      ${s.place_libre ? (() => {
        const p = s.place_libre, v = p.suggestion;
        return `<div class="alerte-place" role="status">
          <div><b>${p.libres > 1 ? `${nombre(p.libres)} places libres` : "Une place libre"} dans ${esc(p.casier_nom)}</b>
            <span>${v.a_deplacer ? "À y mettre" : "Suggestion"} : ${titreVin(v)}${v.appellation ? ` · ${esc(v.appellation)}` : ""}${v.valeur ? ` · ${euros(v.valeur)}` : ""}${v.a_deplacer && v.depuis ? `, actuellement sur ${esc(v.depuis)}` : ""}</span></div>
          <div class="actions"><a class="bouton petit" href="#/caves/${p.cave_id}?placer=${v.bouteille_id}">Ranger celle-ci</a>
            <button type="button" class="bouton petit secondaire-clair" id="choisir-vin" data-cave="${p.cave_id}" data-casier="${p.casier_id}">Choisir un autre vin</button></div></div>`;
      })() : ""}
    </div>
    <div class="alveoles" aria-hidden="true" style="--colonnes:${colonnes};--colonnes-mobile:${Math.min(colonnes, 10)}">
      ${montrees.map((c, i) => `<i style="--c:var(--c-${c});--i:${i}"></i>`).join("")}${"<i class=\"libre\"></i>".repeat(vides)}
      ${pastilles.length > MAX ? `<span class="reste">et ${nombre(pastilles.length - MAX)} de plus</span>` : ""}
    </div>
  </section>`;
}

/** Petit bouton « filtre » d'une cave électrique sur le plan : jours restants avant de le changer. */
function puceFiltre(k) {
  let texte = "Filtre", alerte = false;
  if (k.filtre_mois > 0 && k.filtre_date) {
    const d = new Date(k.filtre_date + "T12:00:00");
    const jour = d.getDate();
    d.setDate(1); d.setMonth(d.getMonth() + k.filtre_mois);
    d.setDate(Math.min(jour, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    const jours = Math.round((d - new Date(aujourdhui() + "T12:00:00")) / 864e5);
    alerte = jours <= 14;
    texte = jours < 0 ? "Filtre en retard" : jours === 0 ? "Filtre aujourd'hui" : jours <= 60 ? `Filtre · ${jours} j` : "Filtre";
  } else if (k.filtre_mois > 0) { texte = "Filtre ?"; alerte = true; }
  return `<button type="button" class="puce-filtre${alerte ? " alerte" : ""}" data-filtre-cave="${k.id}" title="Filtre à charbon de cette cave électrique">${ic("filtre")}${texte}</button>`;
}

/** Filtre à charbon d'une cave électrique : durée de vie, dernier remplacement, bouton « Filtre remplacé », historique. */
async function dialogueFiltre(caveId, nom) {
  const r = await api("GET", `caves/${caveId}/filtre`);
  const f = r.filtre || { mois: 0, dernier: null };
  const etat = !f.mois ? "Pas de suivi pour l'instant."
    : f.jours == null ? "Indiquez la date du dernier remplacement pour être prévenu."
    : f.jours < 0 ? `⚠ À changer depuis ${pluriel(-f.jours, "jour")}.` : f.jours === 0 ? "⚠ À changer aujourd'hui."
    : `Prochain remplacement : ${dateFr(f.echeance)} (dans ${pluriel(f.jours, "jour")}).`;
  const d = dialogue(`<span class="surtitre">${ic("filtre")} Filtre à charbon</span><h2>${esc(nom || f.nom || "Cave réfrigérée")}</h2>
    <p class="muted petit-texte" style="margin-top:0">Le filtre à charbon d'une cave électrique se change en général tous les 12 mois. Tessvine vous le rappelle
      sur l'accueil et par une notification Home Assistant, deux semaines avant.</p>
    <div class="form">
      <label>Durée de vie<select name="filtre_mois">${options({ 0: "Pas de filtre à suivre", 3: "3 mois", 6: "6 mois", 12: "12 mois", 18: "18 mois", 24: "24 mois" }, String(f.mois || 12))}</select></label>
      <label>Dernier remplacement<input type="date" name="filtre_date" value="${esc(f.dernier || "")}" max="${aujourdhui()}"></label>
      <p class="large etat-filtre${f.a_changer && f.mois ? " alerte" : ""}" style="margin:0">${etat}</p>
      ${r.historique.length ? `<p class="large muted petit-texte" style="margin:0">Remplacements : ${r.historique.slice(0, 6).map(dateFr).join(" · ")}</p>` : ""}
    </div>
    <div class="actions"><button class="bouton" type="button" id="filtre-aujourdhui">${ic("filtre")} Filtre remplacé aujourd'hui</button>
      <button class="bouton" data-fermer>Annuler</button><button class="bouton primaire" type="submit">Enregistrer</button></div>`,
  {
    onSubmit: async (data) => {
      await api("PUT", `caves/${caveId}/filtre`, { filtre_mois: data.filtre_mois, filtre_date: data.filtre_date });
      toast(+data.filtre_mois ? "Suivi du filtre enregistré" : "Suivi du filtre arrêté");
      route();
    },
  });
  $("#filtre-aujourdhui", d).onclick = async () => {
    try {
      await api("PUT", `caves/${caveId}/filtre`, { filtre_mois: $("[name=filtre_mois]", d).value === "0" ? 12 : $("[name=filtre_mois]", d).value });
      await api("POST", `caves/${caveId}/filtre`, {});
      d.close(); toast("Filtre remplacé : rappel reprogrammé"); route();
    } catch (err) { toast(err.message, true); }
  };
}

/** Choisir quel vin mettre dans une place libre de la cave électrique : liste par ordre de priorité, avec étiquettes. */
async function dialogueCandidats(caveId, casierId) {
  const liste = await api("GET", "candidats-cave" + (casierId ? `?casier=${casierId}` : ""));
  const d = dialogue(`<span class="surtitre">Place libre</span><h2>Quel vin ranger dans la cave ?</h2>
    <p class="muted petit-texte">Par ordre de priorité : d'abord les vins qui ont le plus d'années de garde devant eux, puis les plus précieux.</p>
    ${liste.length ? `<ul class="a-ranger-liste">${liste.map((c, i) => `<li>
      <div class="etiquette">${vignetteVin(c, "mini", `Étiquette de ${c.nom}`)}</div>
      <div class="grandit"><b>${i === 0 ? `<span style="color:var(--or)">★</span> ` : ""}${titreVin(c)}</b>
        <div class="muted petit-texte">${esc([c.appellation, c.domaine].filter(Boolean).join(" · ")) || "&nbsp;"}</div>
        <div class="petit-texte">${badgeStatut(c.statut)} ${esc([...c.raisons, c.valeur ? euros(c.valeur) : ""].filter(Boolean).join(" · "))}</div>
        <div class="muted petit-texte">${c.a_deplacer ? `Sur ${esc(c.depuis)}` : c.depuis ? `En vrac dans ${esc(c.depuis)}` : "Non rangé"}${c.nombre > 1 ? ` · ×${c.nombre}` : ""}</div></div>
      <a class="bouton petit primaire" href="#/caves/${caveId}?placer=${c.bouteille_id}" data-fermer-lien>Ranger</a></li>`).join("")}</ul>`
      : `<p class="muted">Aucune bouteille à proposer : tout est déjà en cave électrique ou au réfrigérateur.</p>`}`, { large: true });
  $$("[data-fermer-lien]", d).forEach((a) => a.addEventListener("click", () => d.close()));
}

function feuillePlus() {
  const lien = (page, icone, titre) => `<a href="#/${page}"><svg><use href="#i-${icone}"/></svg>${titre}</a>`;
  dialogue(`<span class="surtitre">Tessvine</span><h2>Plus</h2><nav class="feuille-plus">
    ${lien("stats", "stats", "Statistiques")}${lien("envies", "envies", "Envies")}${lien("historique", "historique", "Historique")}${lien("reglages", "reglages", "Réglages")}
    ${$("#retour-ha").hidden ? "" : `<a href="${esc($("#retour-ha").href)}" data-retour-ha><svg><use href="#i-retour"/></svg>${esc(REF.retour?.libelle || "Aperçu")}</a>`}</nav>`);
  $("[data-retour-ha]")?.addEventListener("click", (e) => { $("#dialogue").close(); allerVersHomeAssistant(e); });
}

function carteDDMBieres(s) {
  if (!s.bieres || !s.ddm_bieres) return "";
  const d = s.ddm_bieres;
  const raccourci = (filtre, texte, n) => `<a class="bouton petit" href="#/vins" data-filtre-ddm="${filtre}">${esc(I18N.t(texte))} · ${n}</a>`;
  return `<section class="carte"><div class="titre-carte"><h2>Bières à surveiller</h2></div>
    <div class="actions">${raccourci("proche", "DDM dans les 30 jours", d.proches)}
    ${raccourci("depassee", "DDM dépassée", d.depassees)}${raccourci("sans_date", "Sans DDM", d.sans_date)}</div>
    ${d.a_surveiller.length ? `<ul class="liste">${d.a_surveiller.map((b) => `<li>
      <div class="grandit"><a class="titre tronque" href="#/vins/${esc(b.id)}">${esc(b.nom)}</a>
      <div class="muted petit-texte">${esc([b.domaine, b.style_biere].filter(Boolean).join(" · "))}</div></div>
      <span${b.depassee ? ' class="alerte"' : ""}>${dateLimite(b)}</span><span class="qte">×${b.stock}</span></li>`).join("")}</ul>
      ${raccourci("a_surveiller", "Voir toutes les bières à surveiller", d.proches + d.depassees)}` : ""}</section>`;
}

async function pageAccueil(main) {
  const [s, climat] = await Promise.all([api("GET", "stats"), api("GET", "ha/climat").catch(() => null)]);
  if (!s.references) {
    main.innerHTML = `<div class="carte vide"><div style="height:170px;margin:0 auto 16px">${bouteilleSVG({ couleur: "rouge", nom: "Tessvine" }, "silhouette").replace("<svg ", '<svg style="height:100%;width:auto" ')}</div>
      <span class="surtitre">Tessvine</span><h1>Bienvenue dans votre cave</h1>
      <p>Commencez par décrire votre cave (casiers, armoire à vin…) puis ajoutez vos premières bouteilles.</p>
      <div class="actions" style="justify-content:center"><a class="bouton" href="#/caves">Créer une cave</a>
      <a class="bouton primaire" href="#/ajouter">Ajouter un vin</a></div></div>`;
    return;
  }
  const mesure = (m, unite, titre) => {
    if (!m) return "";
    if (m.erreur) return `<div><div class="muted petit-texte">${titre}</div><div class="alerte">${esc(m.erreur)}</div></div>`;
    const alerte = m.alerte ? `<div class="alerte petit-texte">⚠ trop ${m.alerte === "haute" ? "élevée" : "basse"} (idéal ${m.min ?? "?"}–${m.max ?? "?"} ${esc(m.unite || unite)})</div>` : `<div class="muted petit-texte">idéal ${m.min ?? "?"}–${m.max ?? "?"} ${esc(m.unite || unite)}</div>`;
    return `<div><div class="muted petit-texte">${titre}</div><div class="mesure${m.alerte ? " alerte" : ""}">${nombre(m.valeur)} ${esc(m.unite || unite)}</div>${alerte}</div>`;
  };
  const blocClimat = climat && climat.configure
    ? `<div class="carte"><span class="surtitre">Home Assistant</span><h2>Climat de la cave</h2><div class="climat">${mesure(climat.temperature, "°C", "Température")}${mesure(climat.humidite, "%", "Humidité")}</div></div>`
    : "";
  const ligneVin = (v) => `<li><span class="mini-bouteille">${bouteilleSVG(v, "silhouette")}</span><div class="grandit"><a class="titre tronque" href="#/vins/${v.id}" style="display:block">${titreVin(v)}</a>
      <span class="muted petit-texte">${esc([v.appellation, v.domaine].filter(Boolean).join(" · "))}${v.garde_fin ? ` · jusqu'en ${v.garde_fin}` : ""}</span></div>
      ${badgeStatut(v.statut)}<span class="qte" title="${pluriel(v.stock, "bouteille")}">×${v.stock}</span></li>`;
  // vins réservés pour une occasion : la date la plus proche d'abord
  const quand = (d) => {
    if (!d) return "";
    const jours = Math.round((new Date(d + "T12:00:00") - new Date(aujourdhui() + "T12:00:00")) / 864e5);
    return jours < 0 ? "passée" : jours === 0 ? "aujourd'hui" : jours === 1 ? "demain" : jours <= 30 ? `dans ${jours} jours` : dateFr(d);
  };
  const occasions = (s.occasions || []).slice(0, 6);
  main.innerHTML = `
    ${casierVivant(s, climat)}
    <div class="actions raccourcis"><button class="bouton" id="sortie-scan">${ic("code-barres")} Sortir une bouteille par son code-barres</button></div>
    <div class="grille duo-a-boire">
      <div class="carte ${s.urgents.length ? "alerte-carte" : ""}"><div class="titre-carte"><h2>À boire vite</h2>
        ${s.urgents.length > 8 ? `<a href="#/vins" data-filtre-statut="urgent,depasse">Voir les ${s.urgents.length}</a>` : ""}</div>
        ${s.urgents.length ? `<ul class="liste">${s.urgents.slice(0, 8).map(ligneVin).join("")}</ul>` : `<p class="muted">Rien d'urgent : toutes vos bouteilles sont dans leur fenêtre de garde.</p>`}</div>
      <div class="carte"><div class="titre-carte"><h2>Prêts à boire</h2>
        ${s.a_boire.length > 8 ? `<a href="#/vins" data-filtre-statut="declin,apogee,a_boire">Voir les ${s.a_boire.length}</a>` : ""}</div>
        ${s.a_boire.length ? `<ul class="liste">${s.a_boire.slice(0, 8).map(ligneVin).join("")}</ul>` : `<p class="muted">Aucun vin dans sa fenêtre de dégustation.</p>`}</div>
    </div>
    ${carteDDMBieres(s)}
    ${occasions.length ? `<div class="carte occasions"><div class="titre-carte"><h2>Réservés pour une occasion</h2></div><ul class="liste">${occasions.map((v) => `<li>
      <span class="mini-bouteille">${bouteilleSVG(v, "silhouette")}</span>
      <div class="grandit"><a class="titre tronque" href="#/vins/${v.id}" style="display:block">${titreVin(v)}</a>
        <span class="petit-texte" style="color:var(--danger);font-weight:600">${esc(v.note_perso)}</span></div>
      ${v.note_date ? `<span class="quand">${quand(v.note_date)}</span>` : ""}<span class="qte">×${v.stock}</span></li>`).join("")}</ul></div>` : ""}
    <p class="lien-stats"><a href="#/stats">${ic("stats")} Voir les statistiques de la cave</a></p>
  `;
  $("#sortie-scan", main).onclick = sortirParCodeBarres;
  $$("[data-filtre-ddm]", main).forEach((a) => a.addEventListener("click", () => {
    filtresVins = { ...FILTRES_VIDES, type_boisson: "biere", ddm: a.dataset.filtreDdm, tri: "date_limite" };
  }));
  $$("[data-filtre-change]", main).forEach((b) => (b.onclick = async () => {
    if (!await confirmer("Filtre à charbon remplacé aujourd'hui ? Le prochain rappel est calculé à partir de cette date.", "Filtre remplacé")) return;
    try { await api("POST", `caves/${b.dataset.filtreChange}/filtre`, {}); toast("Filtre remplacé : rappel reprogrammé"); route(); }
    catch (err) { toast(err.message, true); }
  }));
  $$("[data-filtre-regler]", main).forEach((b) => (b.onclick = () => dialogueFiltre(+b.dataset.filtreRegler)));
  const choisirVin = $("#choisir-vin", main);
  if (choisirVin) choisirVin.onclick = () => dialogueCandidats(+choisirVin.dataset.cave, +choisirVin.dataset.casier);
  $$("[data-filtre-statut]", main).forEach((a) => a.addEventListener("click", () => {
    filtresVins = { ...filtresVins, type_boisson: "vin", statut: a.dataset.filtreStatut, stock: "1" };
  }));
}

/** Lien d'une statistique vers « Mes vins » filtré (attribut data-filtre). */
const versVins = (filtre) => `role="link" tabindex="0" data-filtre='${esc(JSON.stringify(filtre))}'`;


async function pageStats(main) {
  const [s, enCave] = await Promise.all([api("GET", "stats"), api("GET", "vins?stock=1")]);
  if (!s.references) { main.innerHTML = `${enTete("Votre cave", "Statistiques")}<div class="carte vide">Ajoutez des vins pour voir les statistiques de votre cave.</div>`; return; }
  const mouvement = (m) => `<li><span class="signe ${m.type}" aria-label="${m.type === "entree" ? "Entrée" : "Sortie"}">${m.type === "entree" ? "+" : "−"}</span>
      <div class="grandit"><span class="titre">${m.vin_id ? `<a href="#/vins/${m.vin_id}">${esc(m.vin_nom)}</a>` : esc(m.vin_nom)}${m.millesime ? " " + m.millesime : ""}</span>
      <div class="muted petit-texte">${m.type === "entree" ? "+" : "−"}${m.quantite} · ${esc((m.type === "entree" ? REF.raisons_entree : REF.raisons_sortie)[m.raison] || m.raison)} · ${dateFr(m.date)}</div></div>${etoiles(m.note)}</li>`;
  const prixMoyen = s.bouteilles ? s.valeur / s.bouteilles : 0;
  const tuile = (valeur, libelle, attr = "") => `<div class="tuile-stat" ${attr}><strong>${valeur}</strong><span>${libelle}</span></div>`;
  main.innerHTML = `${enTete("Votre cave", "Statistiques")}
    <div class="stats-chiffres">
      ${tuile(nombre(s.bouteilles), s.bouteilles > 1 ? "bouteilles" : "bouteille")}
      ${tuile(nombre(s.references), s.references > 1 ? "références" : "référence")}
      ${tuile(euros(s.valeur), s.valeur_max > s.valeur_min ? `valeur estimée (${euros(s.valeur_min)} à ${euros(s.valeur_max)})` : "valeur estimée")}
      ${s.valeur_payee ? tuile(euros(s.valeur_payee), "payé") : ""}
      ${prixMoyen ? tuile(euros(prixMoyen), "par bouteille en moyenne") : ""}
      ${tuile(nombre(s.bues_annee), `${s.bues_annee > 1 ? "bues" : "bue"} en ${s.annee}`)}
    </div>
    <p class="muted petit-texte">Touchez une ligne ou une barre pour voir les bouteilles correspondantes.</p>

    <h2 class="titre-section">Composition de la cave</h2>
    <div class="stats-grille">
      <div class="carte"><h3>Par couleur</h3>${barres(s.par_couleur, { couleur: true, lien: (l) => versVins({ couleur: l.cle }) })}</div>
      <div class="carte"><h3>Par garde</h3>${barres(s.par_statut.filter((l) => l.bouteilles), { statut: true, lien: (l) => versVins({ statut: l.cle }) })}</div>
      <div class="carte"><h3>Par région</h3>${barres(s.par_region, { lien: (l) => l.cle !== "—" ? versVins({ region: l.cle }) : "" })}</div>
      <div class="carte"><h3>Par cave</h3>${barres(s.par_cave.map((c) => ({ cle: c.id, label: c.capacite ? `${c.nom} (${c.bouteilles}/${c.capacite})` : c.id === null ? "Hors cave" : c.nom, bouteilles: c.bouteilles })),
        { lien: (l) => l.cle ? versVins({ cave_id: String(l.cle) }) : `role="link" tabindex="0" data-aller="#/caves?ranger=1"` })}</div>
      <div class="carte large"><h3>Par millésime</h3>${histogramme(s.par_millesime, { lien: (l) => versVins({ millesime: l.cle }) })}</div>
    </div>

    <h2 class="titre-section">Valeur</h2>
    <div class="carte carte-prix"><div class="titre-carte"><h3>Les vins du plus cher au moins cher</h3>
        <div class="groupe-boutons choix-prix" role="group" aria-label="Prix utilisé">
          <button type="button" data-prix="valeur" class="actif" aria-pressed="true">Valeur estimée</button>
          <button type="button" data-prix="prix_achat" aria-pressed="false">Prix d'achat</button></div></div>
      <div id="classement-prix"></div></div>

    <h2 class="titre-section">Activité</h2>
    <div class="carte"><div class="titre-carte"><h3>Derniers mouvements</h3><span class="muted petit-texte">Ce mois-ci : +${s.entrees_mois} / −${s.sorties_mois}</span></div>
      ${s.derniers_mouvements.length ? `<ul class="liste mouvements-colonnes">${s.derniers_mouvements.slice(0, 8).map(mouvement).join("")}</ul>` : `<p class="muted">Aucun mouvement pour l'instant.</p>`}
      <p style="margin:12px 0 0"><a href="#/historique">Tout l'historique ›</a></p></div>`;
  // classement des vins en cave, du plus cher au moins cher (prix d'une bouteille), selon la valeur ou le prix d'achat
  let champPrix = "valeur", toutVoir = false;
  const classement = () => {
    const avec = enCave.filter((v) => v[champPrix] > 0).sort((a, b) => b[champPrix] - a[champPrix] || sansAccent(a.nom).localeCompare(sansAccent(b.nom)));
    const sans = enCave.length - avec.length;
    const max = avec.length ? avec[0][champPrix] : 1;
    const total = avec.reduce((n, v) => n + v[champPrix] * v.stock, 0);
    const visibles = toutVoir ? avec : avec.slice(0, 10);
    $("#classement-prix", main).innerHTML = avec.length ? `
      <p class="muted petit-texte">Prix d'une bouteille · total ${champPrix === "valeur" ? "estimé" : "payé"} : <b>${euros(total)}</b></p>
      <ol class="liste classement-prix">${visibles.map((v, i) => `<li role="link" tabindex="0" data-aller="#/vins/${v.id}">
        <span class="rang">${i + 1}</span><span class="mini-bouteille">${vignetteVin(v, "silhouette", v.nom)}</span>
        <div class="grandit"><span class="titre">${titreVin(v)}</span>
          <div class="muted petit-texte tronque">${esc([v.appellation || v.region, v.domaine].filter(Boolean).join(" · ")) || "&nbsp;"}</div>
          <span class="jauge-prix" style="--part:${Math.max(4, Math.round(100 * v[champPrix] / max))}%"></span></div>
        <div class="prix"><b>${euros(v[champPrix])}</b><small>×${v.stock} · ${euros(v[champPrix] * v.stock)}</small></div></li>`).join("")}</ol>
      ${avec.length > 10 ? `<button type="button" class="bouton petit" id="prix-tout">${toutVoir ? "Afficher les 10 premiers" : `Voir les ${avec.length} vins`}</button>` : ""}
      ${sans ? `<p class="muted petit-texte" style="margin:10px 0 0">${pluriel(sans, "vin")} sans ${champPrix === "valeur" ? "valeur estimée" : "prix d'achat"} ${sans > 1 ? "ne sont pas classés" : "n'est pas classé"}.</p>` : ""}`
      : `<p class="muted">Aucun vin en cave n'a de ${champPrix === "valeur" ? "valeur estimée" : "prix d'achat"}.</p>`;
    const bouton = $("#prix-tout", main);
    if (bouton) bouton.onclick = () => { toutVoir = !toutVoir; classement(); };
  };
  $$("[data-prix]", main).forEach((b) => (b.onclick = () => {
    champPrix = b.dataset.prix;
    $$("[data-prix]", main).forEach((x) => { x.classList.toggle("actif", x === b); x.setAttribute("aria-pressed", x === b); });
    classement();
  }));
  classement();
  const ouvrir = (e) => {
    const el = e.target.closest("[data-filtre], [data-aller]");
    if (!el || (e.type === "keydown" && e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    if (el.dataset.aller) { location.hash = el.dataset.aller; return; }
    filtresVins = { ...filtresVins, ...FILTRES_VIDES, ...JSON.parse(el.dataset.filtre) };
    location.hash = "#/vins";
  };
  main.addEventListener("click", ouvrir);
  main.addEventListener("keydown", ouvrir);
}

async function pageVins(main) {
  const caves = await api("GET", "caves");
  const statuts = { ...REF.statuts, "urgent,depasse": "⚠ À boire vite ou dépassés", "declin,apogee,a_boire": "✓ Prêts à boire" };
  const tris = { nom: "Tri : nom", millesime: "Tri : millésime", region: "Tri : région", garde: "Tri : à boire en premier", stock: "Tri : quantité", valeur: "Tri : valeur", recent: "Tri : derniers ajouts", date_limite: "Tri : durabilité minimale" };
  const trisVin = ["garde", "millesime"];
  const ddms = { a_surveiller: "Bières à surveiller", proche: "DDM dans les 30 jours", depassee: "DDM dépassée", sans_date: "Sans DDM" };
  const puceCouleur = (k, libelle) => `<button type="button" class="puce${filtresVins.couleur === k ? " actif" : ""}" data-couleur="${esc(k)}" aria-pressed="${filtresVins.couleur === k}">${k ? pastille(k) : ""}${esc(libelle)}</button>`;
  main.innerHTML = `
    ${enTete("Collection", "Vins, bières et spiritueux", `<button class="bouton" id="scan-reference">${ic("code-barres")} Scanner le code-barres</button><a class="bouton primaire" href="#/ajouter">${ic("plus")} Ajouter une référence</a>`)}
    <div class="barre-filtres">
    <div class="filtres">
      <label class="recherche">${ic("recherche")}<input type="search" name="q" placeholder="Nom, producteur, code-barres…" value="${esc(filtresVins.q)}" aria-label="Rechercher"></label>
      <select name="type_boisson" aria-label="Type de boisson">${options({ vin: "Vins", biere: "Bières", spiritueux: "Spiritueux" }, filtresVins.type_boisson, "Toutes les boissons")}</select>
      <select name="statut" aria-label="Garde">${options(statuts, filtresVins.statut, "Toutes gardes")}</select>
      <select name="ddm" aria-label="Durabilité minimale" hidden>${options(ddms, filtresVins.ddm, "Toutes les DDM")}</select>
      <select name="cave_id" aria-label="Cave">${options(Object.fromEntries(caves.filter((c) => !c.parent_id).map((c) => [c.id, c.nom])), filtresVins.cave_id, "Toutes caves")}</select>
      <select name="stock" aria-label="Stock">${options({ 1: "En cave", 0: "Épuisés", all: "Tous" }, filtresVins.stock)}</select>
      <select name="tri" aria-label="Tri"></select>
    </div>
    <div class="puces" id="puces-couleur" role="group" aria-label="Couleur">${puceCouleur("", "Toutes")}${Object.entries(REF.couleurs).map(([k, l]) => puceCouleur(k, l)).join("")}</div>
    </div>
    <p class="petit-texte" id="compte"></p>
    <div id="resultats" class="vins"></div>`;
  $("#scan-reference", main).onclick = scannerReference;
  const gardeSelect = $("select[name=statut]", main);
  const ddmSelect = $("select[name=ddm]", main);
  const triSelect = $("select[name=tri]", main);
  const pucesCouleur = $("#puces-couleur", main);
  const liste = $("#resultats", main);
  const compte = $("#compte", main);
  let requete = 0;
  let typeAffiche;
  const charger = async () => {
    const numero = ++requete;
    const actifs = { ...filtresVins };
    const biere = estBiere(actifs);
    const vin = estVin(actifs);
    if (!vin) {
      actifs.couleur = actifs.statut = actifs.millesime = "";
      if (trisVin.includes(actifs.tri)) actifs.tri = "nom";
    }
    if (!biere) {
      actifs.ddm = "";
      if (actifs.tri === "date_limite") actifs.tri = "nom";
    }
    if (typeAffiche !== actifs.type_boisson) {
      typeAffiche = actifs.type_boisson;
      pucesCouleur.hidden = gardeSelect.hidden = gardeSelect.disabled = !vin;
      ddmSelect.hidden = ddmSelect.disabled = !biere;
      triSelect.innerHTML = options(Object.fromEntries(Object.entries(tris).filter(([k]) => (vin || !trisVin.includes(k)) && (biere || k !== "date_limite"))), actifs.tri);
    }
    const qs = new URLSearchParams(Object.entries(actifs).filter(([, v]) => v !== "")).toString();
    const vins = await api("GET", "vins?" + qs);
    if (numero !== requete || liste.isConnected === false) return;
    const total = vins.reduce((n, v) => n + v.stock, 0);
    const statutsTexte = actifs.statut.split(",").filter(Boolean).map((k) => (REF.statuts[k] || k).toLowerCase()).join(" ou ");
    const precis = [TYPES_BOISSON[actifs.type_boisson] && I18N.t(TYPES_BOISSON[actifs.type_boisson]),
      actifs.q && `« ${actifs.q} »`, actifs.couleur && (REF.couleurs[actifs.couleur] || "").toLowerCase(),
      statutsTexte, actifs.ddm && I18N.t(ddms[actifs.ddm]), actifs.region && `région ${actifs.region}`,
      actifs.millesime && (actifs.millesime === "—" ? "sans millésime" : `millésime ${actifs.millesime}`),
      actifs.cave_id && `cave ${(caves.find((c) => String(c.id) === String(actifs.cave_id)) || {}).nom || ""}`,
      actifs.stock === "0" ? "épuisés" : actifs.stock === "all" ? "en cave et épuisés" : ""].filter(Boolean).join(", ");
    compte.innerHTML = `${pluriel(vins.length, "référence")} · ${pluriel(total, "bouteille")}${precis
      ? ` <span class="filtre-actif">${esc(precis)}</span> <button type="button" class="bouton petit" id="sans-filtre">Tout afficher</button>` : ""}`;
    const sansFiltre = $("#sans-filtre", main);
    if (sansFiltre) sansFiltre.onclick = () => {
      filtresVins = { ...filtresVins, ...FILTRES_VIDES };
      route();
    };
    liste.innerHTML = vins.length ? vins.map((v) => {
      const biere = estBiere(v);
      const spiritueux = estSpiritueux(v);
      const vin = estVin(v);
      const accroche = vin ? (v.appellation || v.domaine) : v.domaine;
      const details = (spiritueux ? [v.categorie_spiritueux, v.pays] : biere ? [v.style_biere, v.region] : [v.appellation ? v.domaine : "", v.region, v.cepages]).filter(Boolean);
      const garde = v.garde_debut || v.garde_fin ? `${v.garde_debut || "…"} – ${v.garde_fin || "…"}` : "";
      return `
      <a class="carte vin${v.stock ? "" : " epuise"}" href="#/vins/${v.id}">
        <div class="vignette">${vignetteVin(v, "mini")}</div>
        <div class="infos">
          ${accroche ? `<span class="appellation tronque">${esc(accroche)}</span>` : ""}
          <span class="nom">${v.favori ? `<span class="coeur" aria-label="Favori">♥</span>` : ""}${titreVin(v)}</span>
          <span class="details tronque">${!vin ? esc(details.join(" · ")) : `<span class="pastille ${esc(v.couleur)}"></span> <span>${esc(REF.couleurs[v.couleur] || "")}</span>${details.length ? " · " + esc([...new Set(details)].join(" · ")) : ""}`}</span>
          <span class="pied">${spiritueux ? badgeSpiritueux() : biere ? `${badgeBiere()}${v.date_limite ? `<span class="garde" title="À consommer de préférence avant le">${dateLimite(v)}</span>` : ""}` : `${badgeStatut(v.statut)}${garde ? `<span class="garde" title="Fenêtre de dégustation">${garde}</span>` : ""}`}</span></div>
        <div class="stock chiffre">${v.stock}<small>${v.stock > 1 ? "bouteilles" : "bouteille"}</small></div>
        ${v.stock ? `<span class="localiser" role="button" tabindex="0" data-localiser="${v.id}" aria-label="Localiser ${esc(v.nom)} dans la cave" title="Localiser dans la cave">${ICONE_LOCALISER}</span>` : ""}
      </a>`;
    }).join("") : `<div class="vide" style="grid-column:1/-1"><span class="surtitre">Aucun résultat</span>${biere ? "Aucune bière ne correspond à ces critères." : actifs.type_boisson === "vin" ? "Aucun vin ne correspond à ces critères." : "Aucune référence ne correspond à ces critères."}</div>`;
  };
  const surLocaliser = (e) => {
    const cible = e.target.closest("[data-localiser]");
    if (!cible || (e.type === "keydown" && e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    e.stopPropagation();
    localiser(+cible.dataset.localiser).catch((err) => toast(err.message, true));
  };
  $("#resultats", main).addEventListener("click", surLocaliser);
  $("#resultats", main).addEventListener("keydown", surLocaliser);
  $("#puces-couleur", main).addEventListener("click", (e) => {
    const b = e.target.closest("[data-couleur]");
    if (!b) return;
    filtresVins.couleur = b.dataset.couleur;
    $$("#puces-couleur .puce", main).forEach((x) => { const on = x === b; x.classList.toggle("actif", on); x.setAttribute("aria-pressed", on); });
    charger().catch((err) => toast(err.message, true));
  });
  let minuteur;
  $(".filtres", main).addEventListener("input", (e) => {
    filtresVins[e.target.name] = e.target.value;
    if (e.target.name === "tri") { try { localStorage.setItem("tessvine-tri", e.target.value); } catch { /* navigation privée */ } }
    clearTimeout(minuteur);
    minuteur = setTimeout(() => charger().catch((err) => toast(err.message, true)), e.target.type === "search" ? 250 : 0);
  });
  await charger();
}

function frise(v, annee) {
  if (!v.garde_debut && !v.garde_fin) return "";
  const debut = v.garde_debut || v.garde_fin - 3, fin = v.garde_fin || v.garde_debut + 5;
  const min = Math.min(v.millesime || debut - 2, annee, debut) - 1, max = Math.max(fin, annee) + 2;
  const pos = (a) => ((a - min) / (max - min) * 100).toFixed(1) + "%";
  return `<div class="frise" aria-label="Fenêtre de dégustation de ${debut} à ${fin}">
    <div class="piste"></div><div class="zone" style="left:${pos(debut)};width:calc(${pos(fin + 1)} - ${pos(debut)})"></div>
    ${v.garde_apogee ? (() => { const fp = v.garde_apogee + Math.max(1, Math.round(((fin) - v.garde_apogee) * 0.4)) - 1;
      return `<div class="zone plateau" style="left:${pos(v.garde_apogee)};width:calc(${pos(fp + 1)} - ${pos(v.garde_apogee)})" title="Apogée : ${v.garde_apogee}${fp > v.garde_apogee ? " à " + fp : ""}"></div>`; })() : ""}
    ${v.garde_apogee ? `<div class="etoile" style="left:${pos(v.garde_apogee + .5)}" title="Apogée ${v.garde_apogee}">★</div>` : ""}
    <div class="repere" style="left:${pos(annee + .5)}"><span>${annee}</span></div>
    <div class="borne" style="left:${pos(debut)}">${debut}</div><div class="borne" style="left:${pos(fin + 1)}">${fin}</div></div>
    <p class="muted petit-texte" style="margin:14px 0 0">À boire de ${debut} à ${fin}${v.garde_apogee ? ` · ★ apogée ${v.garde_apogee}` : ""}</p>`;
}

/** D'où vient la garde (IA, estimation, saisie) et ce que l'IA suggère si elle n'a pas pu l'appliquer. */
function origineGarde(v) {
  const dateIA = v.garde_ia_date ? dateFr(v.garde_ia_date.slice(0, 10)) : "";
  let html = "";
  if (v.garde_source === "ia") {
    html = `Garde estimée par l'IA le ${dateIA}${v.garde_ia_note ? " : " + esc(v.garde_ia_note) : ""}`;
  } else if (v.garde_source === "manuel") {
    html = "Garde saisie à la main : l'IA ne la modifie pas.";
    const differe = v.garde_ia_fin && (v.garde_ia_debut !== v.garde_debut || v.garde_ia_fin !== v.garde_fin);
    if (differe) html += ` L'IA suggère ${v.garde_ia_debut} → ${v.garde_ia_fin}${v.garde_ia_apogee ? ` (apogée ${v.garde_ia_apogee})` : ""}${v.garde_ia_note ? " : " + esc(v.garde_ia_note) : ""}`;
  } else if (v.garde_source === "estimation") {
    html = "Garde estimée automatiquement (règle générale)" + (CAPACITES?.ia_texte?.possible ? " : l'IA l'affinera." : ".");
  } else if (v.garde_debut || v.garde_fin) {
    html = CAPACITES?.ia_texte?.possible ? "Garde importée : l'IA l'affinera lors de son prochain passage." : "";
  }
  return html ? `<p class="petit-texte origine-garde">${html}</p>` : "";
}

const ml = (volume) => `${nombre(volume)} ml`;

function suiviSpiritueux(v, emplacement) {
  if (!v.bouteilles.length) return "";
  return `<section class="suivi-spiritueux" id="suivi-spiritueux" aria-labelledby="titre-suivi">
    <h2 id="titre-suivi">Ouverture et service</h2>
    <ul class="liste">${v.bouteilles.map((b, i) => {
      const nom = `${I18N.t("Bouteille")} ${i + 1}`;
      const reste = b.volume_restant_ml ?? (b.date_ouverture ? null : v.contenance_ml);
      const position = emplacement(b).replace("\u0001", " · ");
      const action = !b.date_ouverture ? "ouvrir" : reste > 0 ? "servir" : "";
      const bouton = (cle, texte, classe = "") => `<button type="button" class="bouton ${classe}" aria-label="${esc(`${I18N.t(texte)} · ${nom}`)}" data-${cle}="${esc(b.id)}">${texte}</button>`;
      return `<li class="suivi-bouteille"><div><strong translate="no">${esc(nom)}</strong> <span class="muted petit-texte">${position}</span>
        <div class="petit-texte">${b.date_ouverture ? `<span>Ouverte le</span> <time datetime="${esc(b.date_ouverture)}">${esc(dateFr(b.date_ouverture))}</time>` : "<span>Fermée</span>"}
          ${reste == null ? "" : ` · <strong>${ml(reste)}</strong> <span>restants</span>`}</div></div>
        <div class="suivi-actions">${action === "ouvrir" ? bouton(action, "Ouvrir") : action === "servir" ? bouton(action, "Servir", "primaire") : ""}
          ${bouton("sortir", "Sortir du stock", "petit")}</div></li>`;
    }).join("")}</ul></section>`;
}

function activerSuiviSpiritueux(zone, v, recharger) {
  let mutationEnCours = false;
  const actualiser = () => { if (zone.isConnected !== false) return recharger(); };
  zone.addEventListener("click", async (e) => {
    const bouton = e.target.closest("button[data-ouvrir], button[data-servir], button[data-sortir]");
    if (!bouton || bouton.disabled || mutationEnCours) return;
    const { ouvrir, servir, sortir } = bouton.dataset;
    const b = v.bouteilles.find((b) => String(b.id) === (ouvrir ?? servir ?? sortir));
    if (!b) return;
    if (sortir !== undefined) {
      try { await dialogueSortie(v, b.id, actualiser); }
      catch (err) { toast(err.message, true); }
    } else if (ouvrir !== undefined && !b.date_ouverture) {
      bouton.disabled = mutationEnCours = true;
      try {
        await api("POST", `bouteilles/${b.id}/ouvrir`, {});
        toast("Bouteille ouverte");
        await actualiser();
      } catch (err) {
        toast(err.message, true);
      } finally {
        bouton.disabled = mutationEnCours = false;
      }
    } else if (servir !== undefined && b.date_ouverture && b.volume_restant_ml > 0) {
      const reste = b.volume_restant_ml;
      dialogue(`<h2>Servir un verre</h2><p>${esc(v.nom)} · ${ml(reste)} <span>restants</span></p>
        <div class="form"><label>Volume à servir (ml)<input name="volume_ml" type="number" min="1" max="${esc(reste)}" step="1" inputmode="numeric" value="${Math.min(30, reste)}" required autofocus></label></div>
        <p class="muted petit-texte">La bouteille reste en stock, même vide.</p>
        <div class="actions"><button type="submit" class="bouton primaire">Servir</button><button type="button" class="bouton" data-fermer>Annuler</button></div>`, {
        onSubmit: async ({ volume_ml }) => {
          const volume = Number(volume_ml);
          if (!Number.isSafeInteger(volume) || volume < 1 || volume > reste) throw new Error(I18N.t("Saisissez un nombre entier de ml dans la limite du volume restant."));
          if (mutationEnCours) return;
          mutationEnCours = true;
          try {
            await api("POST", `bouteilles/${b.id}/servir`, { volume_ml: volume });
            toast("Service enregistré");
            await actualiser();
          } finally { mutationEnCours = false; }
        },
      });
    }
  });
}

function lotsBiere(v) {
  const lots = new Map();
  for (const b of v.bouteilles) {
    const numero = b.lot_biere?.trim() || "";
    const ddm = b.ddm_lot || v.date_limite || "";
    const cle = JSON.stringify([numero, ddm]);
    if (!lots.has(cle)) lots.set(cle, { numero, ddm, quantite: 0 });
    lots.get(cle).quantite++;
  }
  const lignes = [...lots.values()].sort((a, b) => (a.ddm || "9999").localeCompare(b.ddm || "9999")
    || a.numero.localeCompare(b.numero, I18N.locale));
  return `<section class="carte" id="lots-biere" aria-labelledby="titre-lots-biere">
    <h2 id="titre-lots-biere">Lots de bière en stock</h2>
    <p class="muted petit-texte">Première version du suivi des lots : le choix d’un lot à la sortie n’est pas encore disponible.</p>
    ${lignes.length ? `<ul class="liste">${lignes.map(({ numero, ddm, quantite }) => `<li class="emplacement-ligne">
      <div class="grandit">${numero ? `<strong translate="no">${esc(numero)}</strong>` : "<strong>Sans numéro de lot</strong>"}
        <div class="muted petit-texte">${ddm ? `<span>À consommer de préférence avant le</span> <time datetime="${esc(ddm)}">${esc(dateFr(ddm))}</time>` : "Sans DDM"}</div></div>
      <span class="qte">×${nombre(quantite)}</span></li>`).join("")}</ul>` : `<p class="muted">Plus aucune bouteille en cave.</p>`}
  </section>`;
}

async function pageVin(main, id) {
  const v = await api("GET", `vins/${id}`);
  const biere = estBiere(v);
  const spiritueux = estSpiritueux(v);
  const vin = estVin(v);
  const recharger = () => route();
  const prop = (titre, valeur) => valeur || valeur === 0 ? `<div><dt>${titre}</dt><dd>${valeur}</dd></div>` : "";
  const emplacement = (b) => b.cave_id ? `${esc(b.casier || b.cave_nom)}${b.rangee ? `\u0001${positionCase(b)}` : " · en vrac"}` : "Hors cave · non rangée";
  const groupes = {};
  v.bouteilles.forEach((b) => { const k = emplacement(b); groupes[k] = groupes[k] || { b, n: 0 }; groupes[k].n++; });
  const surtitre = [vin ? v.appellation : "", v.region, v.pays !== "France" ? v.pays : ""].filter(Boolean);
  const visuel = `<div class="fiche-visuel">
        <div class="photo${v.a_photo ? "" : " scene"}" id="cadre-photo">${v.a_photo ? `<img src="${urlPhoto(v)}" alt="Étiquette de ${esc(v.nom)}" id="photo-vin" title="Agrandir">` : bouteilleSVG(v, "grand")}
          ${v.a_photo_verso ? `<img src="${urlVerso(v)}" alt="Contre-étiquette de ${esc(v.nom)}" class="face-verso" id="photo-verso-vin" title="Agrandir" loading="lazy">
            <button type="button" class="retourner" id="retourner" aria-label="Retourner la bouteille" title="Voir le verso">${ic("retourner")}</button>` : ""}</div>
        <div class="actions" id="actions-etiquette">
          <label class="bouton petit">${ic("camera")} ${v.a_photo ? "Changer la photo" : "Photo de l'étiquette"}
            <input type="file" accept="image/*" capture="environment" hidden id="photo"></label>
          ${v.a_photo && CAPACITES.detourage ? `<button class="bouton petit" id="changer-fond">${ic("palette")} Fond</button>` : ""}
          ${v.a_photo ? `<button class="bouton petit discret" id="suppr-photo">Retirer</button>` : ""}
          ${v.a_photo_verso ? "" : `<label class="bouton petit discret">${ic("camera")} Photo du verso
            <input type="file" accept="image/*" capture="environment" hidden data-verso></label>`}
        </div>
        ${v.a_photo_verso ? `<div class="actions" id="actions-verso" hidden>
          <label class="bouton petit">${ic("camera")} Changer le verso<input type="file" accept="image/*" capture="environment" hidden data-verso></label>
          <button class="bouton petit discret" id="suppr-verso">Retirer le verso</button></div>` : ""}
      </div>`;
  main.innerHTML = `
    ${lienRetour("#/vins", "Collection")}
    <div class="fiche${spiritueux ? " fiche-spiritueux" : ""}">
      ${spiritueux ? "" : visuel}
      <div class="grille">
        <div class="carte">
          <div class="fiche-tete">
            <div style="min-width:0;flex:1">
              ${surtitre.length ? `<span class="surtitre">${esc([...new Set(surtitre)].join(" · "))}</span>` : ""}
              <h1>${v.favori ? `<span style="color:var(--accent-lien);font-size:.7em;vertical-align:.15em" aria-label="Favori">♥</span> ` : ""}${esc(v.nom)}${vin && v.millesime ? ` <span class="millesime">${esc(v.millesime)}</span>` : ""}</h1>
              ${v.domaine ? `<div class="sous-titre">${esc(v.domaine)}</div>` : ""}
              ${v.note_perso ? `<p class="note-perso" role="note">${ic("epingle")} ${esc(v.note_perso)}${v.note_date ? ` · ${dateFr(v.note_date)}` : ""}</p>` : ""}
              <div class="etiquettes">${spiritueux ? badgeSpiritueux() : biere ? badgeBiere() : `${pastille(v.couleur)} ${esc(v.couleur_label)} ${badgeStatut(v.statut)}`} ${v.note_moyenne != null ? etoiles(v.note_moyenne) : ""}</div></div>
            <div class="compteur" title="Bouteilles en cave">
              ${spiritueux ? "" : `<button class="bouton rond" id="moins" ${v.stock ? "" : "disabled"} aria-label="Sortir une bouteille">−</button>`}
              <div class="valeur" aria-label="bouteilles en cave">${v.stock}</div>
              <button class="bouton rond" id="plus" aria-label="${biere ? "Ajouter un lot" : "Ajouter une bouteille"}">+</button>
            </div>
          </div>
          ${vin ? frise(v, REF.annee) + origineGarde(v) : ""}
          ${spiritueux ? suiviSpiritueux(v, emplacement) : ""}
          <div class="actions actions-vin">
            ${spiritueux ? "" : `<button class="bouton primaire" id="sortir" ${v.stock ? "" : "disabled"}>${ic("soir")} Déguster / sortir</button>`}
            <button class="bouton" id="deplacer" ${v.stock ? "" : "disabled"}>${ic("deplacer")} Déplacer</button>
            ${v.bouteilles.some((b) => b.cave_id) ? `<button class="bouton" id="localiser">${ICONE_LOCALISER} Localiser</button>` : ""}
            <button class="bouton" id="entrer">${ic("entree")} ${biere ? "Ajouter un lot" : "Ajouter des bouteilles"}</button>
            <a class="bouton" href="#/vins/${v.id}/modifier">${ic("crayon")} Modifier</a>
            ${vin ? `<button class="bouton" id="garde-ia">${ic("etincelle")} Garde par l'IA</button>` : ""}
            <button class="bouton" id="favori">${ic(v.favori ? "coeur-plein" : "envies")} ${v.favori ? "Favori" : "Ajouter aux favoris"}</button>
            <button class="bouton danger" id="supprimer">${ic("poubelle")} Supprimer</button>
          </div>
        </div>
        <div class="carte"><h2>Caractéristiques</h2><dl class="proprietes">
          ${spiritueux ? prop("Distillerie", esc(v.domaine)) + prop("Catégorie de spiritueux", esc(v.categorie_spiritueux)) + prop("Contenance", v.contenance_ml ? ml(v.contenance_ml) : "")
            : biere ? prop("Brasserie", esc(v.domaine)) + prop("Style de bière", esc(v.style_biere)) + prop("DDM de référence", dateLimite(v))
            : prop("Appellation", esc(v.appellation)) + prop("Cépages", esc(v.cepages))}
          ${prop("Région", esc(v.region))}${prop("Pays", esc(v.pays))}
          ${spiritueux ? "" : prop("Format", esc(v.format))}${prop("Degré", v.degre != null ? v.degre + " %" : "")}
          ${prop("Prix d'achat", v.prix_achat != null ? euros(v.prix_achat) : "")}${vin ? prop("Valeur estimée", v.valeur != null ? `${euros(v.valeur)}${v.valeur_min != null && v.valeur_max != null && v.valeur_max > v.valeur_min
            ? ` <span class="muted petit-texte">(${euros(v.valeur_min)} à ${euros(v.valeur_max)})</span>` : ""}${v.valeur_source === "manuel"
            ? ` <span class="muted petit-texte">· saisie à la main</span>` : ""}` : "") : ""}
          ${prop("Fournisseur", esc(v.fournisseur))}
          ${vin ? prop("À boire", v.garde_debut || v.garde_fin ? `${v.garde_debut || "?"} → ${v.garde_fin || "?"}` : "") + prop("Apogée", v.garde_apogee) : ""}
        </dl>
        ${v.accords ? `<h3 style="margin-top:20px">Accords</h3><p>${esc(v.accords)}</p>` : ""}
        ${v.notes ? `<h3 style="margin-top:20px">Notes</h3><p style="white-space:pre-line">${esc(v.notes)}</p>` : ""}</div>
        ${biere ? lotsBiere(v) : ""}
        <div class="carte"><div class="titre-carte"><h2>Emplacements</h2></div>
          ${v.bouteilles.length ? `<ul class="liste">${Object.entries(groupes).map(([k, g]) => `<li class="emplacement-ligne">${g.b.rangee ? `<span class="position">${positionCase(g.b)}</span>` : `<span class="position" style="opacity:.5">—</span>`}<span class="grandit">${g.b.cave_id ? `<a href="#/caves/${g.b.cave_id}?vin=${v.id}">${k.split("\u0001")[0]}</a>` : k}</span><span class="qte">×${g.n}</span></li>`).join("")}</ul>`
            : `<p class="muted">Plus aucune bouteille en cave.</p>`}</div>
        <div class="carte"><h2>Historique & dégustations</h2>
          ${v.mouvements.length ? `<div class="defile"><table class="tableau empilable sans-vin"><thead><tr><th>Date</th><th>Mouvement</th><th>Note</th><th>Commentaire</th></tr></thead><tbody>
          ${v.mouvements.map((m) => `<tr><td style="white-space:nowrap">${dateFr(m.date)}</td>
            <td style="white-space:nowrap"><span class="signe ${m.type}" aria-hidden="true">${m.type === "entree" ? "+" : "−"}</span>${m.quantite} ${esc(I18N.t((m.type === "entree" ? REF.raisons_entree : REF.raisons_sortie)[m.raison] || m.raison))}</td>
            <td>${celluleNote(m)}</td><td>${esc(m.commentaire)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">Aucun mouvement.</p>`}</div>
      </div>
      ${spiritueux ? visuel : ""}
    </div>`;
  if (spiritueux && v.bouteilles.length) activerSuiviSpiritueux($("#suivi-spiritueux", main), v, recharger);
  if (!spiritueux) $("#moins", main).onclick = $("#sortir", main).onclick = () => dialogueSortie(v, null, recharger);
  if ($(".sans-vin", main)) activerNoter($(".sans-vin", main), () => v.mouvements, recharger);
  $("#deplacer", main).onclick = () => dialogueDeplacer(v).catch((err) => toast(err.message, true));
  $("#plus", main).onclick = () => dialogueEntree(v, recharger);
  $("#entrer", main).onclick = () => dialogueEntree(v, recharger);
  const boutonIA = $("#garde-ia", main);
  if (boutonIA) boutonIA.onclick = async () => {
    if (!CAPACITES.ia_texte?.possible) {
      return toast(`IA indisponible : ${CAPACITES.ia_texte?.raison || "inconnue"}. Voir Réglages → IA.`, true, 7000);
    }
    if (v.garde_source === "manuel" && !(await confirmer("Remplacer la garde saisie à la main par l'estimation de l'IA ?", "Remplacer"))) return;
    boutonIA.disabled = true;
    boutonIA.textContent = "L'IA réfléchit…";
    try {
      const r = await api("POST", `vins/${v.id}/garde-ia`, {});
      toast(`Garde estimée par l'IA : ${r.garde_debut} → ${r.garde_fin}`);
      recharger();
    } catch (err) { toast(err.message, true); boutonIA.disabled = false; boutonIA.innerHTML = `${ic("etincelle")} Garde par l'IA`; }
  };
  const boutonLocaliser = $("#localiser", main);
  if (boutonLocaliser) boutonLocaliser.onclick = () => localiser(v.id).catch((err) => toast(err.message, true));
  $("#favori", main).onclick = async () => { await api("PUT", `vins/${v.id}`, { favori: !v.favori }); recharger(); };
  $("#supprimer", main).onclick = async () => {
    if (await confirmer(`Supprimer définitivement « ${v.nom} » et ses ${v.stock} bouteille(s) ? L'historique des dégustations est conservé.`, "Supprimer")) {
      await api("DELETE", `vins/${v.id}`);
      toast(spiritueux ? "Spiritueux supprimé" : biere ? "Bière supprimée" : "Vin supprimé");
      location.hash = "#/vins";
    }
  };
  $("#photo", main).onchange = async (e) => {
    const fichier = e.target.files[0];
    if (!fichier) return;
    toast(CAPACITES.detourage ? "Détourage de la bouteille…" : "Envoi de la photo…", false, 60000);
    try {
      const r = await api("PUT", `vins/${v.id}/photo`, { image: await redimensionner(fichier, 1600), fond: CAPACITES.detourage ? CAPACITES.fond_defaut : "", cadrage: CAPACITES.cadrage_defaut });
      toast(r.avertissement || "Photo enregistrée", !!r.avertissement);
      recharger();
    } catch (err) { toast(err.message, true); }
  };
  const photoVin = $("#photo-vin", main);
  if (photoVin) photoVin.onclick = () => plein_ecran(urlPhoto(v),
    v.a_photo_originale ? avecCle(`api/vins/${v.id}/photo?original=1&v=${encodeURIComponent(v.updated_at)}`) : null, titreVin(v));
  const fond = $("#changer-fond", main);
  if (fond) fond.onclick = () => dialogueFond(async (choix, cadrage) => {
    await api("POST", `vins/${v.id}/photo/fond`, { fond: choix, cadrage });
    recharger();
  }, avecCle(`api/vins/${v.id}/photo?original=1&v=${encodeURIComponent(v.updated_at)}`));
  const suppr = $("#suppr-photo", main);
  if (suppr) suppr.onclick = async () => { await api("DELETE", `vins/${v.id}/photo`); recharger(); };
  // contre-étiquette : cachée derrière le bouton « retourner », remplaçable indépendamment de l'étiquette
  $$("[data-verso]", main).forEach((input) => (input.onchange = async (e) => {
    const fichier = e.target.files[0];
    if (!fichier) return;
    try {
      await api("PUT", `vins/${v.id}/verso`, { image: await redimensionner(fichier, 1600) });
      toast("Verso enregistré");
      recharger();
    } catch (err) { toast(err.message, true); }
  }));
  const retourner = $("#retourner", main);
  if (retourner) retourner.onclick = () => {
    const cadre = $("#cadre-photo", main);
    const verso = cadre.classList.toggle("cote-verso");
    cadre.classList.remove("pivote");
    void cadre.offsetWidth;  // relance l'animation
    cadre.classList.add("pivote");
    retourner.title = verso ? "Voir l'étiquette" : "Voir le verso";
    $("#actions-etiquette", main).hidden = verso;
    $("#actions-verso", main).hidden = !verso;
  };
  const voirVerso = $("#photo-verso-vin", main);
  if (voirVerso) voirVerso.onclick = () => plein_ecran(urlVerso(v), null, "Contre-étiquette");
  const supprVerso = $("#suppr-verso", main);
  if (supprVerso) supprVerso.onclick = async () => { await api("DELETE", `vins/${v.id}/verso`); recharger(); };
}

function redimensionner(fichier, max = 1200) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const r = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * r);
      c.height = Math.round(img.height * r);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => reject(new Error("Image illisible"));
    img.src = URL.createObjectURL(fichier);
  });
}

/** Année de la première entrée en cave (sert de référence pour la garde d'un vin sans millésime). */
function anneeAchat(v) {
  const dates = (v.mouvements || []).filter((m) => m.type === "entree").map((m) => m.date).sort();
  return String(dates[0] || v.created_at || "").slice(0, 4);
}

function donneesBoisson(data, avant) {
  // Un changement de type en édition doit aussi effacer les champs de l'ancien type.
  const sansGarde = { couleur: "autre", appellation: "", cepages: "", millesime: "",
    garde_debut: "", garde_apogee: "", garde_fin: "", garde_source: "" };
  const sansBiere = { style_biere: "", date_limite: "" };
  if (estSpiritueux(data)) {
    const contenance = Number(data.contenance_ml);
    if (!Number.isSafeInteger(contenance) || contenance < 1) throw new Error(I18N.t("Saisissez une contenance entière supérieure à 0 ml."));
    return { ...data, ...sansGarde, ...sansBiere, contenance_ml: contenance,
      categorie_spiritueux: (data.categorie_spiritueux || "").trim() };
  }
  const sansSpiritueux = avant && estSpiritueux(avant) ? { contenance_ml: null, categorie_spiritueux: "" } : {};
  if (estBiere(data)) return { ...data, ...sansGarde, ...sansSpiritueux };
  return { ...data, type_boisson: "vin", ...sansBiere, ...sansSpiritueux };
}

function champsAjoutAssisté(champs, resultat) {
  const local = resultat?.local;
  const catalogue = resultat?.externe?.vin;
  const typeIA = champs.type_boisson;
  const typeCatalogue = catalogue?.type_boisson;
  const type = local?.type_boisson || (typeIA && typeCatalogue && typeIA !== typeCatalogue ? null : typeIA || typeCatalogue);
  const suite = { ...champs };
  if (Object.hasOwn(TYPES_BOISSON, type)) suite.type_boisson = type;
  else delete suite.type_boisson;
  if (type === "vin") {
    const millesime = local?.millesime ?? champs.millesime ?? catalogue?.millesime;
    if (millesime != null) suite.millesime = millesime;
  } else if (type || resultat) delete suite.millesime;
  if (type === "spiritueux" && suite.contenance_ml == null) {
    const format = suite.format || local?.format || catalogue?.format || "";
    const mesure = /^(\d+(?:[.,]\d+)?)\s*(ml|cl|l)$/i.exec(format.trim());
    if (mesure) {
      const ml = Number(mesure[1].replace(",", ".")) * { ml: 1, cl: 10, l: 1000 }[mesure[2].toLowerCase()];
      const arrondi = Math.round(ml);
      if (arrondi > 0 && Number.isSafeInteger(arrondi) && Math.abs(ml - arrondi) < 1e-8) suite.contenance_ml = arrondi;
    }
  }
  return suite;
}

async function pageFormulaire(main, id, params = "") {
  const type = new URLSearchParams(params).get("type_boisson");
  const defaut = { couleur: "rouge", pays: "France", ...champsAjoutAssisté(ajout?.champs || {}),
    ...(Object.hasOwn(TYPES_BOISSON, type) ? { type_boisson: type } : {}), code_barre: ajout?.code_barre || ajout?.champs?.code_barre || "" };
  const [v, caves] = await Promise.all([id ? api("GET", `vins/${id}`) : Promise.resolve(defaut), api("GET", "caves")]);
  const brouillon = !id && ajout?.brouillon ? ajout : null;
  const a = REF.autocompletion;
  const champ = (nom, libelle, attrs = "", reserve = "") => `<label${reserve ? ` data-boisson="${reserve}"` : ""}>${libelle}<input name="${nom}" value="${esc(v[nom])}" ${attrs}></label>`;
  main.innerHTML = `
    ${lienRetour(id ? `#/vins/${id}` : "#/vins", id ? (estSpiritueux(v) ? "Fiche du spiritueux" : estBiere(v) ? "Fiche de la bière" : "Fiche du vin") : "Collection")}
    <div class="carte formulaire-vin"><span class="surtitre">${id ? esc(v.nom) : "Nouvelle référence"}</span><h1 id="titre-formulaire"></h1>
    ${!id && ajout?.source ? `<p class="muted">${{ off: "Fiche pré-remplie depuis Open Food Facts", ia: "Fiche pré-remplie par l'IA à partir de l'étiquette", photo: "Complétez la fiche de la bouteille photographiée", envie: "Fiche reprise de votre envie" }[ajout.source] || ""} : vérifiez et complétez.</p>` : ""}
    ${brouillon ? `<div class="apercu-ajout"><img id="apercu" src="${avecCle(`api/brouillons/${brouillon.brouillon}/image?fond=${brouillon.fond || ""}&cadrage=${brouillon.cadrage || ""}`)}" alt="Photo de la bouteille">
      ${CAPACITES.detourage ? `<button class="bouton petit" type="button" id="fond-ajout">${ic("palette")} Changer de fond</button>` : ""}</div>` : ""}
    <form class="form" id="formulaire" autocomplete="off">
      <fieldset><legend>Identité</legend>
        <label>Type de boisson<select name="type_boisson" required>${options(TYPES_BOISSON,
          !id && ajout && !Object.hasOwn(TYPES_BOISSON, v.type_boisson) ? "" : estVin(v) ? "vin" : v.type_boisson,
          !id && ajout ? "Type à confirmer" : undefined)}</select></label>
        ${champ("nom", '<span id="libelle-nom"></span>', 'required')}
        ${champ("domaine", '<span id="libelle-domaine"></span>', 'list="l-domaines"')}
        ${champ("style_biere", "Style de bière", 'placeholder="IPA, stout, pils…"', "biere")}
        ${champ("date_limite", "DDM de référence", 'type="date"', "biere")}
        ${champ("categorie_spiritueux", "Catégorie de spiritueux", 'placeholder="Whisky, rhum, gin…"', "spiritueux")}
        ${champ("contenance_ml", "Contenance (ml) *", 'type="number" inputmode="numeric" min="1" step="1" required', "spiritueux")}
        ${champ("appellation", "Appellation", 'list="l-appellations"', "vin")}
        ${champ("region", "Région", 'list="l-regions"')}
        ${champ("pays", "Pays", 'list="l-pays"')}
        <label data-boisson="vin">Couleur<select name="couleur">${options(REF.couleurs, v.couleur)}</select></label>
        ${champ("millesime", "Millésime", `type="number" min="1800" max="${REF.annee + 1}" placeholder="Non millésimé"`, "vin")}
        ${champ("cepages", "Cépages", 'list="l-cepages" placeholder="Merlot, Cabernet franc"', "vin")}
        ${champ("format", "Format", 'list="l-formats"', "vin biere")}
        ${champ("degre", "Degré (%)", 'type="number" step="0.1" min="0" max="25"')}
        ${champ("code_barre", "Code-barres", 'inputmode="numeric" placeholder="Rempli par le scan"')}
        <div data-boisson="biere spiritueux" style="align-self:end"><button class="bouton" type="button" id="scanner-formulaire">${ic("code-barres")} Scanner le code-barres</button></div>
      </fieldset>
      <fieldset><legend>Achat & valeur</legend>
        ${champ("prix_achat", `Prix d'achat (par bouteille)<small class="muted" translate="no"> ${I18N.devise}</small>`, 'type="number" step="0.01" min="0"')}
        ${champ("valeur", `Valeur actuelle estimée<small class="muted" translate="no"> ${I18N.devise}</small>`, 'type="number" step="0.01" min="0"')}
        ${champ("fournisseur", "Fournisseur / caviste", 'list="l-fournisseurs"')}
      </fieldset>
      <fieldset data-boisson="vin"><legend>Garde</legend>
        ${champ("garde_debut", "À boire à partir de", 'type="number" min="1800" max="2200"')}
        ${champ("garde_apogee", "Apogée", 'type="number" min="1800" max="2200"')}
        ${champ("garde_fin", "À boire avant (fin)", 'type="number" min="1800" max="2200"')}
        <div style="align-self:end"><button class="bouton" type="button" id="estimer">${ic("etincelle")} Estimer</button></div>
        <input type="hidden" name="garde_source" value="${esc(v.garde_source ?? "")}">
        <p class="muted petit-texte large" style="margin:0">« Estimer » applique une règle générale (couleur, appellation, prix, millésime).${CAPACITES.ia_texte?.possible ? " L'IA de Home Assistant l'affinera ensuite, puis chaque mois." : ""} Une garde corrigée à la main n'est jamais modifiée par l'IA.</p>
      </fieldset>
      ${id ? "" : `<fieldset><legend>Bouteilles</legend>
        <label>Nombre de bouteilles<input type="number" name="quantite" min="0" max="500" value="1"></label>
        ${rangement ? `<p style="margin:0;align-self:end">${esc(rangement.cave_nom)}, emplacement ${positionCase(rangement)}</p>
          <input type="hidden" name="cave_id" value="${rangement.cave_id}"><input type="hidden" name="rangee" value="${rangement.rangee}">
          <input type="hidden" name="colonne" value="${rangement.colonne}">`
        : `<label>Ranger dans<select name="cave_id"><option value="">Non rangées</option>${caves.filter((c) => !c.parent_id).map((c) => `<option value="${c.id}" data-libre="${c.capacite ? c.capacite - c.bouteilles : ""}">${esc(c.nom)}${c.capacite ? ` (${c.capacite - c.bouteilles} place(s) libre(s))` : ""}</option>`).join("")}</select></label>
          <div class="large choix-emplacements"></div>`}
        <label>Raison<select name="raison">${options(REF.raisons_entree, "achat")}</select></label>
        ${champsLotBiere(true)}
      </fieldset>`}
      <label class="large"><span id="libelle-accords"></span><input name="accords" value="${esc(v.accords)}" placeholder="Agneau, fromages affinés…"></label>
      <label class="large">Note personnelle<input name="note_perso" maxlength="200" value="${esc(v.note_perso || "")}" placeholder="À boire pour un anniversaire…"></label>
      <label>Date de l'occasion (facultatif)<input type="date" name="note_date" value="${esc(v.note_date || "")}"></label>
      <p class="muted petit-texte" style="margin:0;align-self:end">Avec une date, Home Assistant vous le rappelle 7 jours avant.</p>
      <label class="large">Notes<textarea name="notes">${esc(v.notes)}</textarea></label>
      <label class="case large"><input type="checkbox" name="favori" value="1" ${v.favori ? "checked" : ""}> ♥ Favori</label>
      <div class="actions large"><button class="bouton primaire" type="submit">${id ? "Enregistrer" : "Ajouter à ma cave"}</button>
        <a class="bouton" href="${id ? `#/vins/${id}` : "#/vins"}" id="annuler">Annuler</a></div>
    </form></div>
    ${datalist("l-domaines", a.domaines)}${datalist("l-appellations", a.appellations)}${datalist("l-regions", [...new Set([...a.regions, "Alsace", "Beaujolais", "Bordeaux", "Bourgogne", "Champagne", "Jura", "Languedoc", "Loire", "Provence", "Rhône", "Roussillon", "Savoie", "Sud-Ouest", "Corse"])].sort())}
    ${datalist("l-pays", [...new Set([...a.pays, "France", "Italie", "Espagne", "Portugal", "Allemagne", "Suisse", "États-Unis", "Argentine", "Chili", "Afrique du Sud", "Australie", "Nouvelle-Zélande"])])}
    ${datalist("l-cepages", a.cepages)}${datalist("l-fournisseurs", a.fournisseurs)}
    ${datalist("l-formats", [...new Set(["33 cl", "37,5 cl", "44 cl", "50 cl", "75 cl", "Magnum 1,5 L", "Jéroboam 3 L", "Clavelin 62 cl", ...a.formats])])}`;
  const form = $("#formulaire", main);
  const formatDefaut = () => ({ biere: "33 cl", spiritueux: "", vin: "75 cl" }[form.type_boisson.value] || "");
  const ajusterType = () => {
    const biere = form.type_boisson.value === "biere";
    const spiritueux = form.type_boisson.value === "spiritueux";
    $$('[data-boisson]', form).forEach((el) => {
      const masque = !el.dataset.boisson.split(" ").includes(form.type_boisson.value);
      el.hidden = masque;
      $$("input, select, button", el).forEach((champ) => { champ.disabled = masque; });
    });
    $("#titre-formulaire", main).textContent = id ? (spiritueux ? "Modifier le spiritueux" : biere ? "Modifier la bière" : "Modifier le vin")
      : (spiritueux ? "Ajouter un spiritueux" : biere ? "Ajouter une bière" : "Ajouter un vin");
    $("#libelle-nom", form).textContent = spiritueux ? "Nom du spiritueux *" : biere ? "Nom de la bière *" : "Nom de la cuvée *";
    $("#libelle-domaine", form).textContent = spiritueux ? "Distillerie" : biere ? "Brasserie" : "Domaine / producteur";
    $("#libelle-accords", form).textContent = spiritueux ? "Accords" : biere ? "Accords mets & bières" : "Accords mets & vins";
    form.nom.placeholder = biere || spiritueux ? "" : "Château Margaux, Clos des Mouches…";
    form.degre.max = biere || spiritueux ? "100" : "25";
  };
  if (!id && !form.format.value) form.format.value = formatDefaut();
  let formatPersonnalise = !!v.format || !!id;
  form.format.addEventListener("input", () => { formatPersonnalise = true; });
  form.type_boisson.addEventListener("change", () => {
    if (!formatPersonnalise) form.format.value = formatDefaut();
    ajusterType();
  });
  ajusterType();
  $("#scanner-formulaire", main).onclick = async () => {
    const code = await scanner();
    if (code) form.code_barre.value = code;
  };
  $("#estimer", main).onclick = async () => {
    const qs = new URLSearchParams({ couleur: form.couleur.value, millesime: form.millesime.value, region: form.region.value,
      appellation: form.appellation.value, prix_achat: form.prix_achat.value, valeur: form.valeur.value,
      annee_achat: id ? anneeAchat(v) : "" });
    const g = await api("GET", "garde?" + qs);
    if (!g.garde_debut) return toast("Pas d'estimation pour cette couleur", true);
    form.garde_debut.value = g.garde_debut; form.garde_apogee.value = g.garde_apogee ?? ""; form.garde_fin.value = g.garde_fin;
    form.garde_source.value = "estimation";
    toast(g.reference === "achat"
      ? `Estimé comme ${g.niveau_label}. Sans millésime, la garde est comptée à partir de l'achat (${g.annee_reference})`
      : `Estimé comme ${g.niveau_label}`, false, g.reference === "achat" ? 5000 : undefined);
  };
  $("#annuler", main).onclick = () => { ajout = null; };
  ["garde_debut", "garde_apogee", "garde_fin"].forEach((c) => form[c].addEventListener("input", () => (form.garde_source.value = "manuel")));
  const boutonFond = $("#fond-ajout", main);
  if (boutonFond) boutonFond.onclick = () => dialogueFond(async (choix, cadrage) => {
    if (choix) await api("POST", `brouillons/${brouillon.brouillon}/rendu`, { fond: choix, cadrage });
    brouillon.fond = choix;
    brouillon.cadrage = cadrage;
    $("#apercu", main).src = avecCle(`api/brouillons/${brouillon.brouillon}/image?fond=${choix}&cadrage=${cadrage}`);
  }, avecCle(`api/brouillons/${brouillon.brouillon}/image`), brouillon.cadrage);
  // fiche pré-remplie sans garde : on propose tout de suite une estimation
  if (!id && form.type_boisson.value === "vin" && ajout?.champs && !v.garde_fin) $("#estimer", main).click();
  const zoneChoix = $(".choix-emplacements", form);
  const choixForm = zoneChoix ? selecteurEmplacements($("select[name=cave_id]", form), zoneChoix,
    { quantite: () => form.quantite.value, couleur: () => form.type_boisson.value === "vin" ? form.couleur.value : "autre" }) : null;
  if (choixForm) {
    form.quantite.addEventListener("input", choixForm.rafraichir);
    form.type_boisson.addEventListener("change", choixForm.rafraichir);
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      if (!id && ajout && !form.type_boisson.value) throw new Error(I18N.t("Type à confirmer"));
      const data = donneesBoisson(Object.fromEntries(new FormData(form)), id ? v : null);
      if (!id && estBiere(data)) normaliserLotBiere(data);
      data.favori = !!data.favori;
      if (choixForm) data.emplacements = choixForm.valeur();
      if (brouillon) data.photo = { brouillon: brouillon.brouillon, fond: brouillon.fond || "", cadrage: brouillon.cadrage || "" };
      const vin = id ? await api("PUT", `vins/${id}`, data) : await api("POST", "vins", data);
      ajout = null;
      REF = await api("GET", "referentiel");
      toast(id ? "Modifications enregistrées" : estSpiritueux(data)
        ? (rangement ? "Spiritueux ajouté et rangé dans le plan" : "Spiritueux ajouté à la cave") : estBiere(data)
        ? (rangement ? "Bière ajoutée et rangée dans le plan" : "Bière ajoutée à la cave")
        : (rangement ? "Vin ajouté et rangé dans le plan" : "Vin ajouté à la cave"));
      if (id) location.hash = `#/vins/${vin.id}`; else apresAjout(vin.id);
    } catch (err) { toast(err.message, true); }
  };
}

/* ------------------------------------------------------------------ ajout assisté : scan, photo, IA */

/** Photo en grand (pour lire l'étiquette), avec bascule vers la photo d'origine. */
function plein_ecran(url, urlOriginal, titre) {
  const d = dialogue(`<div class="plein-ecran"><img src="${url}" alt="${titre}" id="pe-image"></div>
    ${urlOriginal ? `<div class="actions"><button type="button" class="bouton" id="pe-original">Photo d'origine</button></div>` : ""}`, { large: true });
  const bascule = $("#pe-original", d);
  if (bascule) bascule.onclick = () => {
    const img = $("#pe-image", d);
    const original = img.src.includes("original=1");
    img.src = original ? url : urlOriginal;
    bascule.textContent = original ? "Photo d'origine" : "Photo mise en scène";
  };
}

function dialogueFond(choisir, urlOriginal, cadrageActuel) {
  let cadrage = cadrageActuel || CAPACITES.cadrage_defaut || "etiquette";
  const vignettes = CAPACITES.fonds.map((f) => `<button type="button" class="vignette-fond" data-fond="${esc(f.id)}">
      <img src="fonds/${esc(f.id)}.jpg" alt=""><span>${esc(f.label)}</span></button>`).join("");
  const d = dialogue(`<span class="surtitre">Photo</span><h2>Choisir le fond</h2>
    <div class="plats cadrages" role="radiogroup" aria-label="Cadrage">${(CAPACITES.cadrages || []).map((c) =>
      `<button type="button" class="bouton petit${c.id === cadrage ? " actif" : ""}" data-cadrage="${esc(c.id)}">${esc(c.label)}</button>`).join("")}</div>
    <div class="fonds">${vignettes}<button type="button" class="vignette-fond" data-fond=""><img src="${urlOriginal}" alt=""><span>Photo d'origine</span></button></div>
    <p class="muted petit-texte" id="etat-fond"></p>`);
  $$("[data-cadrage]", d).forEach((b) => (b.onclick = () => {
    cadrage = b.dataset.cadrage;
    $$("[data-cadrage]", d).forEach((x) => x.classList.toggle("actif", x === b));
    $("#etat-fond", d).textContent = "Choisissez maintenant un fond.";
  }));
  $$("[data-fond]", d).forEach((b) => (b.onclick = async () => {
    $$("[data-fond]", d).forEach((x) => (x.disabled = true));
    $("#etat-fond", d).textContent = "Détourage et mise en scène…";
    try { await choisir(b.dataset.fond, cadrage); d.close(); toast("Photo mise à jour"); }
    catch (err) { $("#etat-fond", d).textContent = err.message; $$("[data-fond]", d).forEach((x) => (x.disabled = false)); }
  }));
}

function chargerScript(src) {
  return new Promise((resolve, reject) => {
    if ($(`script[src="${src}"]`)) return resolve();
    const s = document.createElement("script");
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error("Lecteur de code-barres indisponible"));
    document.head.appendChild(s);
  });
}

/* Lecture des codes-barres : BarcodeDetector natif quand il existe (Android), sinon ZXing.
   L'image est essayée telle quelle puis tournée d'un quart de tour : sur une bouteille debout,
   le code-barres de la contre-étiquette est souvent vertical. */
const FORMATS_NATIFS = ["ean_13", "ean_8", "upc_a", "upc_e"];
let lecteurZX = null;
let detecteurNatif;

async function zxing() {
  await chargerScript("vendor/zxing-0.21.3.min.js");
  const Z = window.ZXing;
  if (!lecteurZX) {
    lecteurZX = new Z.MultiFormatReader();
    lecteurZX.setHints(new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8,
      Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E]], [Z.DecodeHintType.TRY_HARDER, true]]));
  }
  return Z;
}

async function natif() {
  if (detecteurNatif !== undefined) return detecteurNatif;
  detecteurNatif = null;
  try {
    if ("BarcodeDetector" in window && (await BarcodeDetector.getSupportedFormats()).includes("ean_13")) {
      detecteurNatif = new BarcodeDetector({ formats: FORMATS_NATIFS });
    }
  } catch { /* non pris en charge */ }
  return detecteurNatif;
}

function quartDeTour(source) {
  const c = document.createElement("canvas");
  c.width = source.height;
  c.height = source.width;
  const ctx = c.getContext("2d");
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return c;
}

/** Cherche un code-barres dans un canvas ; renvoie ses chiffres ou null. */
async function lireCanvas(canvas) {
  const detecteur = await natif();
  if (detecteur) {
    try {
      const codes = await detecteur.detect(canvas);
      if (codes.length) return codes[0].rawValue;
    } catch { /* on tente ZXing */ }
  }
  const Z = await zxing();
  for (const c of [canvas, quartDeTour(canvas)]) {
    try {
      return lecteurZX.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(c)))).getText();
    } catch { /* pas de code dans ce sens */ } finally { lecteurZX.reset(); }
  }
  return null;
}

function versCanvas(source, largeurSource, hauteurSource, max) {
  const r = Math.min(1, max / Math.max(largeurSource, hauteurSource));
  const c = document.createElement("canvas");
  c.width = Math.round(largeurSource * r);
  c.height = Math.round(hauteurSource * r);
  c.getContext("2d").drawImage(source, 0, 0, c.width, c.height);
  return c;
}

/** Lit le code-barres d'une photo : plusieurs tailles et un recadrage central, dans les deux sens. */
async function decoderImage(fichier) {
  const img = new Image();
  img.src = URL.createObjectURL(fichier);
  try {
    await img.decode();
    for (const max of [1600, 1000, 2400]) {
      const code = await lireCanvas(versCanvas(img, img.naturalWidth, img.naturalHeight, max));
      if (code) return code;
    }
    // code-barres petit au milieu de la photo : on recadre le centre
    const [w, h] = [img.naturalWidth, img.naturalHeight];
    const centre = document.createElement("canvas");
    centre.width = Math.round(w * 0.6);
    centre.height = Math.round(h * 0.6);
    centre.getContext("2d").drawImage(img, w * 0.2, h * 0.2, centre.width, centre.height, 0, 0, centre.width, centre.height);
    return await lireCanvas(versCanvas(centre, centre.width, centre.height, 1600));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(img.src);
  }
}

/** Fenêtre de scan : caméra en direct si possible, sinon (ou en plus) photo du code ou saisie des chiffres.
    Renvoie le code lu, ou null si l'on annule. */
function scanner() {
  return new Promise((resolve) => {
    const d = dialogue(`<span class="surtitre">Code-barres</span><h2>Scanner la bouteille</h2>
      <div class="viseur" hidden><video playsinline muted></video><div class="cadre"></div></div>
      <p class="petit-texte" id="scan-etat">Ouverture de la caméra…</p>
      <div class="actions" style="justify-content:flex-start;margin-top:8px">
        <label class="bouton primaire">${ic("camera")} Photographier le code-barres<input type="file" accept="image/*" capture="environment" hidden id="scan-photo"></label>
      </div>
      <div class="filtres" style="margin:12px 0 0">
        <input id="scan-chiffres" inputmode="numeric" placeholder="… ou tapez les chiffres" aria-label="Chiffres du code-barres">
        <button class="bouton" type="button" id="scan-ok">OK</button>
      </div>
      <div class="actions"><button class="bouton" data-fermer>Annuler</button></div>`);
    const video = $("video", d);
    const etat = $("#scan-etat", d);
    let fini = false, flux = null;
    const terminer = (code) => {
      if (fini) return;
      fini = true;
      flux?.getTracks().forEach((t) => t.stop());
      if (d.open) d.close();
      resolve(code);
    };
    const surFermeture = () => { if (d.open) return; d.removeEventListener("close", surFermeture); terminer(null); };
    d.addEventListener("close", surFermeture);
    $("#scan-ok", d).onclick = () => { const c = $("#scan-chiffres", d).value.replace(/\D/g, ""); if (c) terminer(c); };
    $("#scan-chiffres", d).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#scan-ok", d).click(); } });
    $("#scan-photo", d).onchange = async (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      if (!f) return;
      etat.textContent = "Lecture de la photo…";
      const code = await decoderImage(f);
      if (code) terminer(code);
      else etat.textContent = "Aucun code-barres lisible sur cette photo. Rapprochez-vous (le code doit remplir une bonne partie de l'image), évitez les reflets, puis réessayez.";
    };
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) {
        etat.textContent = "La caméra en direct n'est pas disponible sur cette connexion : photographiez le code-barres ou tapez ses chiffres.";
        return;
      }
      try {
        ({ flux } = await ouvrirCamera(1920, 1080));
      } catch (err) {
        const raisons = { NotAllowedError: "accès refusé, ou bloqué dans le panneau Home Assistant", SecurityError: "bloquée par le navigateur",
          NotFoundError: "aucune caméra trouvée", NotReadableError: "caméra déjà utilisée par une autre application",
          OverconstrainedError: "caméra non compatible" };
        etat.textContent = `Caméra en direct indisponible (${raisons[err.name] || err.message || err.name}) : photographiez le code-barres ou tapez ses chiffres.`;
        return;
      }
      if (fini) return flux.getTracks().forEach((t) => t.stop());
      const piste = flux.getVideoTracks()[0];
      try { await piste.applyConstraints({ advanced: [{ focusMode: "continuous" }] }); } catch { /* mise au point non réglable */ }
      video.srcObject = flux;
      $(".viseur", d).hidden = false;
      await video.play().catch(() => {});
      etat.textContent = "Visez le code-barres, de près, sans reflet (horizontal ou vertical).";
      const canvas = document.createElement("canvas");
      while (!fini) {
        if (video.videoWidth) {
          const max = 1280;
          const r = Math.min(1, max / Math.max(video.videoWidth, video.videoHeight));
          canvas.width = Math.round(video.videoWidth * r);
          canvas.height = Math.round(video.videoHeight * r);
          canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
          const code = await lireCanvas(canvas);
          if (code) {
            navigator.vibrate?.(80);
            return terminer(code);
          }
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    })();
  });
}

/* ------------------------------------------------------------------ prise de vue guidée
 * Caméra en direct avec une silhouette de bouteille à remplir et le cadre de l'étiquette : la photo est bien cadrée,
 * nette et sans reflet, ce qui améliore la lecture de l'étiquette par l'IA et le détourage. La photo est recadrée sur
 * la bouteille. Sans caméra en direct (adresse http:// locale, refus d'accès), on revient à l'appareil photo du téléphone. */
const cameraGuideePossible = () => !!(navigator.mediaDevices?.getUserMedia && window.isSecureContext);

/* Caméra arrière. Sur les téléphones à plusieurs objectifs, le navigateur choisit parfois le grand-angle, qui lit mal
 * les étiquettes : on prend l'objectif principal (sur Android, la caméra arrière au plus petit numéro), sauf si
 * l'utilisateur en a choisi un autre avec le bouton « Objectif », mémorisé sur l'appareil. */
const CLE_OBJECTIF = "tessvine-objectif";
const objectifMemorise = () => { try { return localStorage.getItem(CLE_OBJECTIF) || ""; } catch { return ""; } };
const memoriserObjectif = (id) => { try { localStorage.setItem(CLE_OBJECTIF, id); } catch { /* navigation privée */ } };
async function camerasArriere() {
  const toutes = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === "videoinput");
  const arriere = toutes.filter((d) => /back|rear|arri[eè]re|environment/i.test(d.label));
  const liste = arriere.length ? arriere : toutes.filter((d) => !/front|avant|user|facetime/i.test(d.label));
  const numero = (d) => +((d.label.match(/camera2? ?(\d+)/i) || [])[1] ?? 99);
  return liste.sort((a, b) => numero(a) - numero(b));
}
async function ouvrirCamera(largeur, hauteur, deviceId = objectifMemorise()) {
  const video = (extra) => ({ audio: false, video: { width: { ideal: largeur }, height: { ideal: hauteur }, ...extra } });
  let flux = null;
  if (deviceId) flux = await navigator.mediaDevices.getUserMedia(video({ deviceId: { exact: deviceId } })).catch(() => null);
  flux = flux || await navigator.mediaDevices.getUserMedia(video({ facingMode: { ideal: "environment" } }));
  const cameras = await camerasArriere();  // les noms des caméras ne sont connus qu'une fois l'accès accordé
  const actuelle = flux.getVideoTracks()[0]?.getSettings?.().deviceId;
  const principale = cameras[0];
  if (!objectifMemorise() && principale && actuelle && principale.deviceId !== actuelle && /camera2? ?\d/i.test(principale.label)) {
    const autre = await navigator.mediaDevices.getUserMedia(video({ deviceId: { exact: principale.deviceId } })).catch(() => null);
    if (autre) { flux.getTracks().forEach((t) => t.stop()); flux = autre; }
  }
  return { flux, cameras };
}
// L'app Home Assistant Android n'ouvre l'appareil photo depuis un formulaire qu'à partir de sa version 2026.11 ;
// avant, et sans https (pas de caméra en direct), seule la galerie est proposée.
function avertissementAndroid() {
  const m = navigator.userAgent.match(/Home Assistant\/(\d{4})\.(\d+)[^(]*\(Android/);
  if (!m || cameraGuideePossible() || +m[1] * 100 + +m[2] >= 202611) return "";
  return `<div class="carte note-android">${ic("camera")}<div><b>Sur Android, l'appareil photo ne s'ouvre pas directement</b>
    <span class="muted">Votre application Home Assistant n'affiche que la galerie quand elle est ouverte avec une adresse locale (http). Prenez la photo avec l'appareil photo du téléphone, puis choisissez-la dans la galerie. Pour l'appareil photo direct : mettez à jour l'application Home Assistant (version 2026.11 ou plus récente), ou ouvrez Home Assistant avec son adresse https.</span></div></div>`;
}

function photoGuidee(mode = "face") {
  return new Promise((resolve) => {
    const textes = mode === "verso"
      ? { titre: "Verso de la bouteille", conseil: "Contre-étiquette dans le cadre, code-barres bien visible" }
      : { titre: "Étiquette de la bouteille", conseil: "Bouteille dans la silhouette, étiquette de face dans le cadre" };
    const ecran = document.createElement("div");
    ecran.className = "camera-guidee";
    ecran.innerHTML = `<video playsinline muted autoplay></video>
      <svg class="guide" aria-hidden="true"></svg>
      <div class="camera-haut"><b>${textes.titre}</b><span>${textes.conseil}</span><span class="astuce">Bien éclairée, sans reflet · téléphone à la hauteur de l'étiquette</span></div>
      <div class="camera-message" hidden></div>
      <label class="camera-zoom" hidden><span>Zoom</span><input type="range" min="1" max="1" step="0.1" value="1"></label>
      <img class="camera-apercu" alt="" hidden>
      <div class="camera-bas">
        <button type="button" class="bouton camera-annuler">Annuler</button>
        <button type="button" class="camera-declencheur" aria-label="Prendre la photo"></button>
        <button type="button" class="bouton camera-flash" hidden aria-pressed="false">Flash</button>
        <button type="button" class="bouton camera-objectif" hidden>Objectif</button>
        <label class="bouton camera-natif">Appareil photo<input type="file" accept="image/*" capture="environment" hidden></label>
      </div>
      <div class="camera-bas camera-valider" hidden>
        <button type="button" class="bouton camera-reprendre">Reprendre</button>
        <button type="button" class="bouton primaire camera-ok">Utiliser cette photo</button>
      </div>`;
    document.body.append(ecran);
    document.documentElement.classList.add("camera-ouverte");
    const video = $("video", ecran), svg = $("svg.guide", ecran), message = $(".camera-message", ecran);
    let flux = null, cadre = null, photo = null, fini = false;

    const terminer = (fichier) => {
      if (fini) return;
      fini = true;
      flux?.getTracks().forEach((t) => t.stop());
      window.removeEventListener("resize", dessiner);
      ecran.remove();
      document.documentElement.classList.remove("camera-ouverte");
      resolve(fichier || null);
    };
    // silhouette d'une bordelaise (repère 100 × 300), le cadre de l'étiquette sur le corps
    const BOUTEILLE = "M43 0 H57 V8 H56 V62 C56 82 78 92 78 112 V288 Q78 300 66 300 H34 Q22 300 22 288 V112 C22 92 44 82 44 62 V8 H43 Z";
    function dessiner() {
      const W = ecran.clientWidth, H = ecran.clientHeight;
      const h = Math.min(H * 0.66, (W * 0.78) * 3), w = h / 3;
      const x = (W - w) / 2, y = (H - h) / 2 + H * 0.02;
      cadre = { x: x - w * 0.18, y: y - h * 0.04, w: w * 1.36, h: h * 1.08 };  // zone gardée, un peu plus large que la silhouette
      const k = h / 300;
      const etiquette = mode === "verso" ? { x: 26, y: 150, w: 48, h: 112 } : { x: 25, y: 140, w: 50, h: 105 };
      svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
      svg.innerHTML = `<path fill="rgba(10,8,12,.62)" fill-rule="evenodd" d="M0 0 H${W} V${H} H0 Z" />
        <g transform="translate(${x} ${y}) scale(${k})">
          <path d="${BOUTEILLE}" fill="none" stroke="#fff" stroke-width="${1.6 / k * 1.2}" stroke-dasharray="${8 / k} ${6 / k}"/>
          <rect x="${etiquette.x}" y="${etiquette.y}" width="${etiquette.w}" height="${etiquette.h}" rx="3" fill="none" stroke="#d6b26a" stroke-width="${2 / k}"/>
          <text x="50" y="${etiquette.y + etiquette.h / 2}" text-anchor="middle" dominant-baseline="middle" fill="#d6b26a" font-size="${13 / k}" font-family="sans-serif" font-weight="600">${I18N.t(mode === "verso" ? "CONTRE-ÉTIQUETTE" : "ÉTIQUETTE")}</text>
        </g>`;
      // trou dans le voile sombre : la silhouette reste bien visible
      svg.firstElementChild.setAttribute("d", `M0 0 H${W} V${H} H0 Z ` + transformerChemin(BOUTEILLE, x, y, k));
    }
    // applique translation et échelle à un chemin simple (commandes M H V C Q Z en coordonnées absolues)
    function transformerChemin(d, tx, ty, k) {
      return d.replace(/([MHVCQZ])([^MHVCQZ]*)/g, (_, c, args) => {
        const n = args.trim() ? args.trim().split(/[\s,]+/).map(Number) : [];
        if (c === "H") return `H${tx + n[0] * k} `;
        if (c === "V") return `V${ty + n[0] * k} `;
        if (c === "Z") return "Z ";
        return c + n.map((v, i) => (i % 2 ? ty + v * k : tx + v * k)).join(" ") + " ";
      });
    }
    const echec = (texte) => {
      message.hidden = false;
      message.innerHTML = `${esc(texte)}<br><small>Utilisez le bouton « Appareil photo » ci-dessous.</small>`;
      $(".camera-declencheur", ecran).disabled = true;
    };

    $(".camera-annuler", ecran).onclick = () => terminer(null);
    $(".camera-natif input", ecran).onchange = (e) => terminer(e.target.files[0]);
    ecran.addEventListener("keydown", (e) => { if (e.key === "Escape") terminer(null); });
    window.addEventListener("resize", dessiner);
    dessiner();

    (async () => {
      try {
        const demarrer = async (deviceId) => {
          const ouvert = await ouvrirCamera(3840, 2160, deviceId);
          if (fini) { ouvert.flux.getTracks().forEach((t) => t.stop()); return; }
          flux?.getTracks().forEach((t) => t.stop());
          flux = ouvert.flux;
          video.srcObject = flux;
          await video.play().catch(() => {});
          const piste = flux.getVideoTracks()[0];
          const capacites = piste.getCapabilities?.() || {};
          const flash = $(".camera-flash", ecran);
          flash.hidden = !capacites.torch;
          flash.setAttribute("aria-pressed", "false");
          flash.onclick = async () => {
            const on = flash.getAttribute("aria-pressed") !== "true";
            try { await piste.applyConstraints({ advanced: [{ torch: on }] }); flash.setAttribute("aria-pressed", on); } catch { /* sans flash */ }
          };
          // zoom de l'objectif, quand le téléphone le permet
          const zoom = $(".camera-zoom", ecran), curseur = $("input", zoom);
          zoom.hidden = !(capacites.zoom && capacites.zoom.max > capacites.zoom.min);
          if (!zoom.hidden) {
            Object.assign(curseur, { min: capacites.zoom.min, max: Math.min(capacites.zoom.max, 10), step: capacites.zoom.step || 0.1 });
            curseur.value = piste.getSettings?.().zoom || capacites.zoom.min;
            curseur.oninput = () => piste.applyConstraints({ advanced: [{ zoom: +curseur.value }] }).catch(() => {});
          }
          // changer d'objectif (principal, grand-angle, téléobjectif…) ; le choix est mémorisé
          const objectif = $(".camera-objectif", ecran);
          objectif.hidden = ouvert.cameras.length < 2;
          objectif.onclick = () => {
            const ids = ouvert.cameras.map((c) => c.deviceId);
            const suivant = ids[(ids.indexOf(piste.getSettings?.().deviceId) + 1) % ids.length];
            memoriserObjectif(suivant);
            demarrer(suivant).catch(() => echec("La caméra en direct n'est pas disponible."));
          };
        };
        await demarrer();
      } catch (err) {
        echec(err?.name === "NotAllowedError" ? "L'accès à la caméra a été refusé." : "La caméra en direct n'est pas disponible.");
      }
    })();

    // déclencher : on garde la zone autour de la silhouette, en pleine définition
    $(".camera-declencheur", ecran).onclick = () => {
      const vw = video.videoWidth, vh = video.videoHeight;
      if (!vw || !vh) return;
      const W = ecran.clientWidth, H = ecran.clientHeight;
      const echelle = Math.max(W / vw, H / vh);  // la vidéo remplit l'écran (object-fit: cover)
      const ox = (W - vw * echelle) / 2, oy = (H - vh * echelle) / 2;
      let sx = (cadre.x - ox) / echelle, sy = (cadre.y - oy) / echelle;
      let sw = cadre.w / echelle, sh = cadre.h / echelle;
      sx = Math.max(0, sx); sy = Math.max(0, sy); sw = Math.min(vw - sx, sw); sh = Math.min(vh - sy, sh);
      const toile = document.createElement("canvas");
      toile.width = Math.round(sw); toile.height = Math.round(sh);
      toile.getContext("2d").drawImage(video, sx, sy, sw, sh, 0, 0, toile.width, toile.height);
      toile.toBlob((blob) => {
        if (!blob) return;
        photo = new File([blob], `bouteille-${mode}.jpg`, { type: "image/jpeg" });
        const apercu = $(".camera-apercu", ecran);
        apercu.src = URL.createObjectURL(blob);
        apercu.hidden = false;
        ecran.classList.add("fige");
        $$(".camera-bas", ecran)[0].hidden = true;
        $(".camera-valider", ecran).hidden = false;
      }, "image/jpeg", 0.92);
    };
    $(".camera-reprendre", ecran).onclick = () => {
      photo = null;
      $(".camera-apercu", ecran).hidden = true;
      ecran.classList.remove("fige");
      $$(".camera-bas", ecran)[0].hidden = false;
      $(".camera-valider", ecran).hidden = true;
    };
    $(".camera-ok", ecran).onclick = () => terminer(photo);
  });
}

async function pageAjouter(main) {
  CAPACITES = await api("GET", "capacites");
  main.innerHTML = `
    ${enTete("Nouvelle référence", "Ajouter une référence", `<button class="bouton" id="scan-reference">${ic("code-barres")} Scanner le code-barres</button>
      <a class="bouton" href="#/vins/nouveau?type_boisson=spiritueux">${ic("plus")} Ajouter un spiritueux</a>`)}
    ${rangement ? `<div class="carte bandeau-rangement">${ic("epingle")} La bouteille sera rangée dans <b>${esc(rangement.cave_nom)}</b>, emplacement ${positionCase(rangement)}.
      <button class="bouton petit" id="annuler-rangement">Ne pas la ranger</button></div>` : ""}
    <div class="tuiles-ajout">
      <label class="carte tuile-ajout"><span class="icone">${ic("camera")}</span><b>Photographier la bouteille</b>
        <span class="muted">D'abord l'étiquette, puis le verso${CAPACITES.ia.possible ? " : l'IA remplit la fiche et trouve le code-barres" : ""}${CAPACITES.detourage ? ". La bouteille est détourée et posée sur un fond de cave" : ""}</span>
        <input type="file" accept="image/*" capture="environment" hidden id="t-photo"></label>
      <a class="carte tuile-ajout" href="#/ajouter" id="t-galerie"><span class="icone">${ic("camera")}</span><b>Choisir 2 photos (étiquette + verso)</b>
        <span class="muted">Une photo pour l'étiquette, une pour le verso (facultatif), puis une seule lecture</span></a>
      <a class="carte tuile-ajout secondaire" href="#/vins/nouveau" id="t-main"><span class="icone">${ic("crayon")}</span><b>Saisir à la main</b><span class="muted">Formulaire complet</span></a>
      <a class="carte tuile-ajout secondaire" href="#/vins/nouveau?type_boisson=biere" id="t-biere"><span class="icone">${ic("crayon")}</span><b>Ajouter une bière</b><span class="muted">Formulaire complet</span></a>
    </div>
    ${avertissementAndroid()}
    <div id="resultat"></div>`;
  ajout = null;
  const resultat = $("#resultat", main);
  $("#scan-reference", main).onclick = scannerReference;
  $("#t-main", main).onclick = () => { ajout = null; };
  $("#t-biere", main).onclick = () => { ajout = null; };
  const annulerRangement = $("#annuler-rangement", main);
  if (annulerRangement) annulerRangement.onclick = () => { rangement = null; route(); };
  const montrer = () => resultat.scrollIntoView({ behavior: "smooth", block: "start" });

  /** Demande la photo du verso ; renvoie le fichier, ou null si l'utilisateur l'ignore. */
  const demanderVerso = () => new Promise((resolve) => {
    const zone = $("#e-verso-choix", resultat);
    zone.hidden = false;
    $("#v-photo", zone).onchange = (e) => { zone.hidden = true; resolve(e.target.files[0] || null); };
    $("#v-photo", zone).closest("label").onclick = async (e) => {
      if (!cameraGuideePossible() || e.target.matches("input")) return;
      e.preventDefault();
      const fichier = await photoGuidee("verso");
      if (fichier) { zone.hidden = true; resolve(fichier); }
    };
    $("#v-ignorer", zone).onclick = () => { zone.hidden = true; resolve(null); };
  });

  const traiterPhoto = async (fichier, fichierVersoFourni = null) => {
    resultat.innerHTML = `<div class="carte traitement"><div class="apercu-ajout"><img id="apercu" alt="Photo de la bouteille"></div>
      <ul class="liste etapes"><li id="e-envoi">◌ Envoi de la photo…</li>
      ${CAPACITES.detourage ? `<li id="e-detour">◌ Détourage de la bouteille…</li>` : ""}
      <li id="e-verso">◌ Verso de la bouteille</li>
      ${CAPACITES.ia.possible ? `<li id="e-ia">◌ Lecture de l'étiquette par l'IA…</li>` : ""}</ul>
      <div class="carte verso-choix" id="e-verso-choix" hidden>
        <b>Photographiez maintenant le verso</b>
        <p class="muted petit-texte">La contre-étiquette donne plus d'informations (cépages, degré…) et le code-barres, qui servira à sortir la bouteille d'un simple scan.</p>
        <div class="actions"><label class="bouton primaire">${ic("camera")} Photographier le verso<input type="file" accept="image/*" capture="environment" hidden id="v-photo"></label>
          <button class="bouton" id="v-ignorer">Ignorer</button></div></div>
      <div id="e-existe"></div>
      <div class="actions" id="e-actions" hidden>
        ${CAPACITES.detourage ? `<button class="bouton" id="e-fond">${ic("palette")} Changer de fond</button>` : ""}
        <button class="bouton primaire" id="e-suite">Continuer</button></div></div>`;
    montrer();
    const etape = (id, texte) => { const li = $("#" + id, resultat); if (li) li.textContent = texte; };
    const image = await redimensionner(fichier, 1600);
    $("#apercu", resultat).src = image;
    let ident;
    try { ident = (await api("POST", "brouillons", { image })).id; etape("e-envoi", "✓ Photo reçue"); }
    catch (err) { etape("e-envoi", "✕ " + err.message); return; }
    ajout = { champs: {}, brouillon: ident, fond: "", source: "photo" };
    const lent = setTimeout(() => etape("e-detour", "◌ Détourage… (la première fois, le modèle de détourage est téléchargé : patientez une minute)"), 6000);
    const detourage = CAPACITES.detourage && api("POST", `brouillons/${ident}/rendu`, { fond: CAPACITES.fond_defaut, cadrage: CAPACITES.cadrage_defaut })
      .then(() => {
        ajout.fond = CAPACITES.fond_defaut;
        ajout.cadrage = CAPACITES.cadrage_defaut;
        $("#apercu", resultat).src = avecCle(`api/brouillons/${ident}/image?fond=${ajout.fond}&cadrage=${ajout.cadrage}`);
        etape("e-detour", "✓ Bouteille détourée");
      })
      .catch((err) => etape("e-detour", "✕ Détourage impossible : " + err.message))
      .finally(() => clearTimeout(lent));

    // le verso pendant que le détourage tourne
    const fichierVerso = fichierVersoFourni || await demanderVerso();
    let verso = null, codeVerso = null;
    if (fichierVerso) {
      etape("e-verso", "◌ Lecture du verso…");
      try {
        [verso, codeVerso] = await Promise.all([redimensionner(fichierVerso, 1600), decoderImage(fichierVerso).catch(() => null)]);
        etape("e-verso", codeVerso ? `✓ Verso reçu, code-barres ${codeVerso}` : "✓ Verso reçu");
        ajout.verso = verso;  // gardé dans la fiche avec la photo de l'étiquette
      } catch {
        verso = null;
        codeVerso = null;
        etape("e-verso", "– Verso illisible, ignoré");
      }
    } else {
      etape("e-verso", "– Verso ignoré");
    }

    const lecture = CAPACITES.ia.possible && api("POST", `brouillons/${ident}/lire`, verso ? { verso } : {})
      .then((r) => {
        ajout.champs = { ...r.champs, ...ajout.champs };
        ajout.source = "ia";
        const libelles = { type_boisson: "type de boisson", nom: "nom", domaine: "domaine", appellation: "appellation", region: "région", couleur: "couleur",
          millesime: "millésime", cepages: "cépages", degre: "degré", valeur: "valeur", accords: "accords", notes: "description" };
        const trouves = Object.keys(libelles).filter((k) => r.champs[k] != null && r.champs[k] !== "");
        const manquants = Object.keys(libelles).filter((k) => !trouves.includes(k));
        const titre = [r.champs.nom, r.champs.millesime].filter(Boolean).join(" ");
        etape("e-ia", trouves.length
          ? `✓ Étiquette lue${titre ? " : " + titre : ""} : ${trouves.length} informations remplies${manquants.length ? ` (à compléter : ${manquants.map((k) => libelles[k]).join(", ")})` : ""}`
          : "✕ L'IA n'a rien pu lire : complétez à la main");
      })
      .catch((err) => etape("e-ia", "✕ Lecture impossible : " + err.message));
    await Promise.all([detourage, lecture]);

    // code-barres : celui lu sur la photo prime sur celui recopié par l'IA
    const code = codeVerso || ajout.champs.code_barre || null;
    if (code) {
      ajout.code_barre = code;
      if (!codeVerso) etape("e-verso", `✓ Verso reçu, code-barres ${code} (lu par l'IA)`);
      try {
        const r = await api("GET", "scan/" + encodeURIComponent(code));
        ajout.champs = champsAjoutAssisté(ajout.champs, r);
        if (r.local) {
          const v = r.local;
          $("#e-existe", resultat).innerHTML = `<div class="carte nouveau-vin-case"><b><span>Déjà dans votre cave</span> : ${estSpiritueux(v) ? badgeSpiritueux() : estBiere(v) ? badgeBiere() : ""} ${titreVin(v)}</b>
            <p class="muted petit-texte">${pluriel(v.stock, "bouteille")}. <span>Ajoutez plutôt des bouteilles à cette référence.</span></p>
            <div class="actions"><button class="bouton primaire" id="e-entree">${ic("entree")} Ajouter des bouteilles</button><a class="bouton" href="#/vins/${v.id}">Voir la fiche</a></div></div>`;
          $("#e-entree", resultat).onclick = () => dialogueEntree(v, () => apresAjout(v.id));
        }
      } catch { /* la vérification est un plus */ }
    }

    $("#e-actions", resultat).hidden = false;
    $("#e-suite", resultat).onclick = () => (location.hash = "#/vins/nouveau");
    const bf = $("#e-fond", resultat);
    if (bf) bf.onclick = () => dialogueFond(async (choix, cadrage) => {
      if (choix) await api("POST", `brouillons/${ident}/rendu`, { fond: choix, cadrage });
      ajout.fond = choix;
      ajout.cadrage = cadrage;
      $("#apercu", resultat).src = avecCle(`api/brouillons/${ident}/image?fond=${choix}&cadrage=${cadrage}`);
    }, avecCle(`api/brouillons/${ident}/image`), ajout.cadrage);
  };

  // deux emplacements, une photo chacun : la sélection multiple n'est pas transmise par tous les WebView
  const choisirPaire = () => {
    const paire = [null, null];
    let urls = [];
    const liberer = () => { urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; };
    const noms = ["Étiquette", "Verso"];
    // le sélecteur de fichiers de l'application Home Assistant ne transmet pas une sélection multiple
    const appHA = /Home Assistant\//.test(navigator.userAgent);
    const afficher = () => {
      liberer();
      urls = paire.map((f) => (f ? URL.createObjectURL(f) : null));
      resultat.innerHTML = `<div class="carte confirm-paire"><div class="paire-vignettes">
        ${noms.map((nom, i) => `<figure><label class="emplacement" data-place="${i}"${urls[i] ? ' draggable="true" title="Glissez sur l\'autre photo pour les intervertir"' : ""}>${urls[i] ? `<img src="${urls[i]}" alt="${nom}">` : `<span class="vide">${ic("camera")}<span>Choisir la photo</span></span>`}
          <input type="file" accept="image/*" hidden data-i="${i}"></label><figcaption>${nom}</figcaption></figure>`).join("")}</div>
        ${appHA ? "" : `<div class="actions"><label class="bouton">Choisir les 2 d'un coup<input type="file" accept="image/*" multiple hidden id="p-multiple"></label></div>
          <p class="muted petit-texte paire-astuce">Vous pouvez aussi glisser vos photos depuis l'ordinateur sur les cases.</p>`}
        <div class="actions"><button class="bouton" id="p-inverser"${paire[0] && paire[1] ? "" : " disabled"}>⇄ Inverser étiquette et verso</button>
          <button class="bouton" id="p-annuler">Annuler</button>
          <button class="bouton primaire" id="p-importer"${paire[0] ? "" : " disabled"}>Importer</button></div></div>`;
      $$("img", resultat).forEach((img) => { img.onerror = () => img.replaceWith(Object.assign(document.createElement("span"), { className: "muted", textContent: img.alt })); });
      $$("input[type=file]", resultat).forEach((input) => {
        input.onchange = () => { if (input.files[0]) { paire[Number(input.dataset.i)] = input.files[0]; afficher(); } };
      });
      const multiple = $("#p-multiple", resultat);
      if (multiple) multiple.onchange = (e) => {
        const f = [...e.target.files].slice(0, 2);
        if (f.length) { paire[0] = f[0]; paire[1] = f[1] || paire[1]; afficher(); }
      };
      $("#p-inverser", resultat).onclick = () => { paire.reverse(); afficher(); };
      // glisser-déposer : des photos depuis l'ordinateur, ou une vignette sur l'autre pour les intervertir
      $$(".emplacement", resultat).forEach((zone) => {
        const i = Number(zone.dataset.place);
        zone.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/x-tessvine-place", String(i)); e.dataTransfer.effectAllowed = "move"; });
        zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("survol"); });
        zone.addEventListener("dragleave", () => zone.classList.remove("survol"));
        zone.addEventListener("drop", (e) => {
          e.preventDefault();
          zone.classList.remove("survol");
          const images = [...(e.dataTransfer.files || [])].filter((f) => f.type.startsWith("image/"));
          if (images.length >= 2) { paire[0] = images[0]; paire[1] = images[1]; }
          else if (images.length === 1) paire[i] = images[0];
          else if (e.dataTransfer.getData("text/x-tessvine-place") !== "" && e.dataTransfer.getData("text/x-tessvine-place") !== String(i)) paire.reverse();
          else return;
          afficher();
        });
      });
      $("#p-annuler", resultat).onclick = () => { liberer(); resultat.innerHTML = ""; };
      $("#p-importer", resultat).onclick = () => { liberer(); traiterPhoto(paire[0], paire[1]); };
    };
    afficher();
    montrer();
  };
  $("#t-galerie", main).onclick = (e) => { e.preventDefault(); choisirPaire(); };

  $("#t-photo", main).onchange = (e) => e.target.files[0] && traiterPhoto(e.target.files[0]);
  $("#t-photo", main).closest("label").addEventListener("click", async (e) => {
    if (!cameraGuideePossible() || e.target.matches("input")) return;
    e.preventDefault();
    const fichier = await photoGuidee("face");
    if (fichier) traiterPhoto(fichier);
  });
}

/** Ouvre le plan de cave sur les bouteilles d'un vin (elles clignotent). */
async function localiser(vinId) {
  const v = await api("GET", `vins/${vinId}`);
  const rangees = v.bouteilles.filter((b) => b.cave_id && b.rangee);
  const dansUneCave = rangees.length ? rangees : v.bouteilles.filter((b) => b.cave_id);
  if (!dansUneCave.length) return toast(v.stock ? "Ce vin n'est rangé dans aucune cave : rangez-le depuis le plan de cave" : "Plus aucune bouteille de ce vin en cave", true, 6000);
  location.hash = `#/caves/${dansUneCave[0].cave_id}?vin=${v.id}`;
}
const ICONE_LOCALISER = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/></svg>`;

async function referenceParCodeBarres() {
  try {
    const code = await scanner();
    if (!code) return null;
    const { local } = await api("GET", "scan/" + encodeURIComponent(code));
    if (!local) toast(`Aucune référence de votre cave ne porte le code-barres ${code}`, true, 6000);
    return local;
  } catch (err) { toast(err.message, true); return null; }
}

/** Un scan neutre : aucune entrée ou sortie avant un choix puis la validation du dialogue dédié. */
async function scannerReference() {
  const code = await scanner();
  if (!code) return;
  let resultat;
  try { resultat = await api("GET", `scan/${encodeURIComponent(code)}`); }
  catch (err) { toast(err.message, true); return; }
  const v = resultat.local;
  if (!v) {
    const catalogue = resultat.externe?.vin;
    const titre = catalogue?.nom || I18N.t("Aucune référence dans votre cave");
    const d = dialogue(`<h2>${esc(titre)}</h2><p>${esc(code)}</p>
      <div class="actions"><button type="button" class="bouton primaire" id="scan-creer">${esc(I18N.t("Créer une fiche"))}</button></div>`);
    $("#scan-creer", d).onclick = () => {
      d.close();
      ajout = { champs: catalogue || {}, code_barre: code, source: catalogue ? "off" : "" };
      location.hash = "#/vins/nouveau";
    };
    return;
  }
  const d = dialogue(`<span class="surtitre">Déjà dans votre cave</span><h2>${titreVin(v)}</h2>
    <p><span>En cave</span> : ${nombre(v.stock)}</p>
    <div class="actions"><a class="bouton primaire" href="#/vins/${esc(v.id)}">Voir la fiche</a>
      <button type="button" class="bouton" id="scan-entree">${ic("entree")} Ajouter des bouteilles</button>
      ${v.stock ? `<button type="button" class="bouton" id="scan-sortie">${ic("soir")} Sortir du stock</button>` : ""}</div>`);
  const choisir = (action) => async () => {
    d.close();
    try { await action(); } catch (err) { toast(err.message, true); }
  };
  $("#scan-entree", d).onclick = choisir(() => dialogueEntree(v, () => apresAjout(v.id)));
  const sortie = $("#scan-sortie", d);
  if (sortie) sortie.onclick = choisir(() => {
    if (estSpiritueux(v)) { location.hash = `#/vins/${v.id}`; return; }
    return dialogueSortie(v, null, () => { location.hash = `#/vins/${v.id}`; });
  });
}

/** Sortir une bouteille en scannant son code-barres, depuis le raccourci de sortie. */
async function sortirParCodeBarres() {
  const v = await referenceParCodeBarres();
  if (!v) return;
  if (!v.stock) return toast(`${v.nom} : plus aucune bouteille en cave`, true, 6000);
  if (estSpiritueux(v)) { location.hash = `#/vins/${v.id}`; return; }
  dialogueSortie(v, null, () => { location.hash = `#/vins/${v.id}`; route(); });
}

/** Après un ajout : retour au plan si la bouteille vient d'y être rangée, sinon à la fiche. */
function apresAjout(vinId) {
  const r = rangement;
  rangement = null;
  location.hash = r ? `#/caves/${r.cave_id}?vin=${vinId}` : `#/vins/${vinId}`;
}

const POSITIONS_ETAGERE = { bas: "du bas", haut: "du haut", gauche: "de gauche", droite: "de droite" };
/** Nom d'un casier : son nom, ou pour une étagère sans nom, sa position (« étagère du bas »). */
const nomCasier = (k) => k.parent_id ? (k.nom || `Étagère ${POSITIONS_ETAGERE[k.position] || "du bas"}`) : (k.nom_casier || "Casier principal");
const titreCasier = (k) => k.parent_id ? k.nom : k.nom_casier;  // affiché au-dessus du casier seulement s'il a un nom
const LETTRE_RANG = (r) => `${String.fromCharCode(64 + ((r - 1) % 26) + 1)}${r > 26 ? Math.ceil(r / 26) : ""}`;

/* ------------------------------------------------------------------ disposition des casiers
 * Un casier a une ou plusieurs profondeurs (rang de devant, rangs derrière). Chacune a une largeur (bouteilles côte à
 * côte), une hauteur (bouteilles empilées) et un empilement : aligné, ou décalé d'une demi-bouteille vers la gauche ou
 * la droite un étage sur deux (en quinconce). Adresse d'une place : colonne, et rangée = (profondeur - 1) × 100 + étage
 * (étage 1 = en haut), comme sur le serveur. */
const PAS_PROFONDEUR = 100;
const PROFONDEURS_MAX = 4;
const EMPILEMENTS = { gauche: "Décalé à gauche", aligne: "Aligné", droite: "Décalé à droite" };
const profondeursDe = (k) => (k.profondeurs && k.profondeurs.length) ? k.profondeurs
  : (k.rangees && k.colonnes ? [{ largeur: k.colonnes, hauteur: k.rangees, empilement: "aligne" }] : []);
const adresse = (rangee) => ({ p: Math.floor((rangee - 1) / PAS_PROFONDEUR) + 1, etage: ((rangee - 1) % PAS_PROFONDEUR) + 1 });
const NOMS_PROFONDEUR = (n) => n === 1 ? ["devant"] : n === 2 ? ["devant", "derrière"] : Array.from({ length: n }, (_, i) => i ? `rang ${i + 1}` : "devant");

// géométrie, en tailles de case. Une bouteille couchée, vue presque de face, occupe 84 % d'une case : les bouteilles
// d'un étage se touchent presque ; en quinconce, l'étage du dessus se cale dans les creux (pas vertical plus court).
const PAS_ETAGE = 0.86, PAS_QUINCONCE = 0.72, DECALAGE_RANG = 0.5, ECART_ECLATE = 0.85;
const allonge = (prof) => (prof.sens || "").startsWith("allonge");
const pasEtage = (prof) => !allonge(prof) && prof.empilement && prof.empilement !== "aligne" ? PAS_QUINCONCE : PAS_ETAGE;
// sens des bouteilles d'un rang (comme dans une vraie cave) ; une bouteille allongée occupe 3,2 cases de large
const SENS = {
  arriere: "Arrière", avant: "Avant", alterne_arriere: "Alterné (arrière)", alterne_avant: "Alterné (avant)",
  allonge_droite: "Allongé (droite)", allonge_gauche: "Allongé (gauche)", allonge_alterne: "Allongé (alterné)",
  allonge_alterne_inverse: "Allongé (alterné inversé)",
};
const SENS_AIDE = {
  arriere: "fond vers vous", avant: "goulot vers vous", alterne_arriere: "fond, goulot, fond…", alterne_avant: "goulot, fond, goulot…",
  allonge_droite: "de côté, goulot à droite", allonge_gauche: "de côté, goulot à gauche",
  allonge_alterne: "de côté, goulots face à face, bouteille de droite plus basse",
  allonge_alterne_inverse: "de côté, goulots face à face, bouteille de droite plus haute",
};
const LONGUEUR_ALLONGE = 3.2, PAS_ALLONGE = 3.28;
/** Vue d'une place : « avant » (goulot vers nous), « fond » (cul de la bouteille vers nous) ou « cote » (allongée). */
function vuePlace(prof, col) {
  const sens = prof.sens || "avant";
  if (sens.startsWith("allonge")) return { vue: "cote", miroir: sens === "allonge_gauche" || ((sens === "allonge_alterne" || sens === "allonge_alterne_inverse") && col % 2 === 0), sfx: "-cote" };
  const fond = sens === "arriere" || (sens === "alterne_arriere" && col % 2 === 1) || (sens === "alterne_avant" && col % 2 === 0);
  return { vue: fond ? "fond" : "avant", miroir: false, sfx: fond ? "-fond" : "" };
}

/** Positions de toutes les places d'un casier (en cases).
 *  Normal : les rangs de derrière sont cachés derrière celui de devant (décalés d'une demi-bouteille).
 *  Éclaté : chaque rang est posé sur sa propre tablette, au-dessus du précédent, pour lire toutes les bouteilles. */
function geometrieCasier(profs, eclate = false, avecRetires = false) {
  const places = [], tablettes = [], supports = [];
  let monte = 0;  // éclaté : hauteur déjà occupée par les rangs de devant
  profs.forEach((prof, i) => {
    const p = i + 1, pas = pasEtage(prof), long = allonge(prof);
    const allongeAlternee = prof.sens === "allonge_alterne" || prof.sens === "allonge_alterne_inverse";
    const pasLargeur = allongeAlternee ? 2.55 : PAS_ALLONGE;
    const dx = i * DECALAGE_RANG, dy = eclate ? -monte : -i * DECALAGE_RANG;
    for (let etage = 1; etage <= prof.hauteur; etage++) {
      const niveau = prof.hauteur - etage;  // 0 = posé sur la tablette
      const quinconce = !long && niveau % 2 === 1 ? (prof.empilement === "droite" ? 0.5 : prof.empilement === "gauche" ? -0.5 : 0) : 0;
      for (let col = 1; col <= prof.largeur; col++) {
        const retire = (prof.sans || []).some(([e, c]) => e === etage && c === col);
        if (retire && !avecRetires) continue;
        const decalageAlternee = allongeAlternee && col % 2 === 0 ? (prof.sens === "allonge_alterne_inverse" ? -0.35 : 0.35) : 0;
        places.push({ p, etage, col, retire, rangee: i * PAS_PROFONDEUR + etage, w: long ? LONGUEUR_ALLONGE : 1, ...vuePlace(prof, col),
          x: (col - 1) * (long ? pasLargeur : 1) + quinconce + dx, y: -niveau * pas + dy + decalageAlternee, z: (profs.length - p) * 200 + niveau + 1 });
      }
      if (allongeAlternee) {
        for (let col = 1; col < prof.largeur; col++) {
          supports.push({ p, x: (col - 1) * pasLargeur + (pasLargeur + LONGUEUR_ALLONGE) / 2 + dx - 0.12,
          y: -niveau * pas + dy - (prof.sens === "allonge_alterne_inverse" ? 0.37 : 0.02),
          z: (profs.length - p) * 200 + niveau, h: 1.15 });
        }
      }
    }
    const rang = places.filter((q) => q.p === p);
    const gauche = Math.min(...rang.map((q) => q.x)), droite = Math.max(...rang.map((q) => q.x + q.w));
    tablettes.push({ p, x: gauche, largeur: droite - gauche, y: dy + 0.92, z: (profs.length - p) * 200,
      verticale: allongeAlternee });
    monte += (prof.hauteur - 1) * pas + 1 + ECART_ECLATE;
  });
  if (!places.length) return { places, tablettes, supports, largeur: 0, hauteur: 0 };
  const x0 = Math.min(...places.map((q) => q.x)), y0 = Math.min(...places.map((q) => q.y));
  [...places, ...tablettes, ...supports].forEach((q) => { q.x -= x0; q.y -= y0; });
  return { places, tablettes, supports, largeur: Math.max(...places.map((q) => q.x + q.w)) + (eclate && profs.length > 1 ? 0.9 : 0.15), hauteur: Math.max(...places.map((q) => q.y)) + 1.08 };
}

/** Un casier dessiné : les bouteilles couchées, rang par rang, posées sur leur tablette.
 *  Chaque élément connaît sa place normale (--x, --y) et sa place en vue éclatée (--xe, --ye) : la classe « eclate »
 *  sur le plan fait glisser les rangs de derrière au-dessus de celui de devant.
 *  surligne : vin dont les bouteilles clignotent ; choix : mode « choisir un emplacement » (seules les places libres réagissent) ;
 *  apercu : dessin de démonstration (configurateur), toutes les places pleines de bouteilles neutres ;
 *  eclate : dessiné directement en vue éclatée. */
function dessinerCasier(k, { surligne = null, choix = false, apercu = false, eclate = false } = {}) {
  const profs = profondeursDe(k);
  const parCase = {};
  (k.bouteilles || []).forEach((b) => { if (b.rangee) parCase[`${b.rangee}-${b.colonne}`] = b; });
  const g = geometrieCasier(profs, false, apercu), ge = geometrieCasier(profs, true, apercu);
  const multi = profs.length > 1;
  const MARGE_G = 0.45, MARGE_H = 0.32;  // place des repères (lettres à gauche, numéros en haut)
  const vars = (a, b) => `--x:${(a.x + MARGE_G).toFixed(3)};--y:${(a.y + MARGE_H).toFixed(3)};--xe:${(b.x + MARGE_G).toFixed(3)};--ye:${(b.y + MARGE_H).toFixed(3)}`;
  const noms = NOMS_PROFONDEUR(profs.length);
  let h = `<div class="plan${choix ? " plan-choix" : ""}${apercu ? " plan-apercu" : ""}${multi ? " multi" : ""}${eclate && multi ? " eclate" : ""}" data-k="${k.id ?? ""}"
    style="--w:${(g.largeur + MARGE_G).toFixed(3)};--h:${(g.hauteur + MARGE_H).toFixed(3)};--we:${(ge.largeur + MARGE_G).toFixed(3)};--he:${(ge.hauteur + MARGE_H).toFixed(3)}">`;
  // tablettes en bois, une par rang (celles de derrière n'apparaissent qu'en vue éclatée)
  g.tablettes.forEach((t, i) => {
    const te = ge.tablettes[i];
    if (!t.verticale) h += `<span class="tablette${i ? " arriere" : ""}" data-p="${t.p}" style="${vars(t, te)};--l:${t.largeur.toFixed(3)};z-index:${t.z}"></span>`;
    if (multi && !apercu) h += `<span class="nom-rang" data-p="${t.p}" style="${vars(t, te)};--l:${t.largeur.toFixed(3)}">${noms[i]}</span>`;
  });
  g.supports.forEach((s, i) => {
    const se = ge.supports[i];
    h += `<span class="tablette verticale${s.p > 1 ? " arriere" : ""}" data-p="${s.p}" style="${vars(s, se)};--h-support:${s.h};z-index:${s.z}"></span>`;
  });
  // repères de chaque rang : numéros de colonne en haut, lettre de chaque étage à gauche
  // (vue normale : ceux du rang de devant ; vue éclatée : ceux de chaque rang)
  if (!apercu) profs.forEach((_, i) => {
    const rang = g.places.filter((q) => q.p === i + 1), rangE = ge.places.filter((q) => q.p === i + 1);
    const haut = (l) => Math.min(...l.map((q) => q.y)), gauche = (l) => Math.min(...l.map((q) => q.x));
    const arriere = i ? " arriere" : "";
    // un repère par colonne (sa place la plus haute) et par étage (sa place la plus à gauche) :
    // ils restent affichés même quand des emplacements ont été retirés (casier en diagonale)
    const premiereCol = {}, premierEtage = {};
    rang.forEach((q, j) => {
      if (!premiereCol[q.col] || q.etage < premiereCol[q.col][0].etage) premiereCol[q.col] = [q, rangE[j]];
      if (!premierEtage[q.etage] || q.col < premierEtage[q.etage][0].col) premierEtage[q.etage] = [q, rangE[j]];
    });
    Object.values(premiereCol).forEach(([q, e]) => {
      h += `<span class="repere col${arriere}" data-p="${i + 1}" style="${vars({ x: q.x, y: haut(rang) - MARGE_H }, { x: e.x, y: haut(rangE) - MARGE_H })}">${q.col}</span>`;
    });
    Object.values(premierEtage).forEach(([q, e]) => {
      h += `<span class="repere rang${arriere}" data-p="${i + 1}" style="${vars({ x: gauche(rang) - MARGE_G, y: q.y }, { x: gauche(rangE) - MARGE_G, y: e.y })}">${LETTRE_RANG(q.etage)}</span>`;
    });
  });
  g.places.forEach((q, j) => {
    const b = parCase[`${q.rangee}-${q.col}`];
    const lieu = `${esc(nomCasier(k))}, ${LETTRE_RANG(q.etage)}${q.col}${multi ? ` (${noms[q.p - 1]})` : ""}`;
    const style = `${vars(q, ge.places[j])};z-index:${q.z}`;
    const commun = `data-k="${k.id ?? ""}" data-p="${q.p}" data-sfx="${q.sfx}"`;
    const forme = q.vue === "cote" ? ` allonge${q.miroir ? " miroir" : ""}` : "";
    const dessin = (symbole) => q.miroir  // allongée, goulot à gauche : le dessin est retourné
      ? `<svg aria-hidden="true" viewBox="0 0 ${LONGUEUR_ALLONGE} 1" preserveAspectRatio="none"><use href="#${symbole}${q.sfx}" width="${LONGUEUR_ALLONGE}" height="1" transform="matrix(-1 0 0 1 ${LONGUEUR_ALLONGE} 0)"/></svg>`
      : `<svg aria-hidden="true"><use href="#${symbole}${q.sfx}"/></svg>`;
    if (b) {
      const a = Bouteilles.couchee(b);
      h += `<button type="button" class="case-cave pleine${forme} ${esc(b.couleur)} ${esc(b.statut)}${b.vin_id === surligne ? " surligne" : ""}" style="${style};color:${a.verre};--capsule:${a.capsule}" ${commun} data-b="${b.id}"${choix ? " disabled" : ""} aria-label="${lieu} : ${esc(b.nom)}${b.millesime ? " " + b.millesime : ""}, ${esc(REF.statuts[b.statut] || "")}">${dessin(a.symbole)}</button>`;
    } else {
      h += apercu  // aperçu : de simples dessins (il peut être placé dans un bouton)
        ? `<span class="case-cave${forme}${q.retire ? " retiree" : ""}" style="${style}" data-p="${q.p}" data-etage="${q.etage}" data-col="${q.col}">${dessin("bouteille-couchee")}</span>`
        : `<button type="button" class="case-cave${forme}" style="${style}" ${commun} data-r="${q.rangee}" data-c="${q.col}" aria-label="${lieu} : libre">${dessin("bouteille-couchee")}</button>`;
    }
  });
  return h + `</div>`;
}

/** Configurateur de disposition (dans la fenêtre d'un casier) : aperçu en direct, profondeurs, largeur, hauteur,
 *  empilement. Renvoie { valeur } : { profondeurs: [...] } à envoyer au serveur. */
function configurateurDisposition(zone, initiales) {
  let profs = initiales.map((p) => ({ largeur: p.largeur, hauteur: p.hauteur, empilement: p.empilement || "aligne", sens: p.sens || "avant",
    sans: (p.sans || []).map((e) => [...e]) }));
  let gomme = false;  // mode « retirer des emplacements » : toucher une place de l'aperçu la retire ou la remet
  let actuel = 0;
  const pas = (champ, v) => `<div class="pas-a-pas" role="group" aria-label="${champ}">
    <button type="button" data-moins="${champ}" aria-label="Moins" ${v <= 1 ? "disabled" : ""}>−</button><output>${v}</output>
    <button type="button" data-plus="${champ}" aria-label="Plus" ${v >= 50 ? "disabled" : ""}>+</button></div>`;
  const rendre = () => {
    const prof = profs[actuel];
    const noms = NOMS_PROFONDEUR(profs.length);
    // les emplacements retirés hors du casier (après avoir réduit la largeur ou la hauteur) sont oubliés
    profs.forEach((p) => { p.sans = (p.sans || []).filter(([e, c]) => e <= p.hauteur && c <= p.largeur); });
    const retires = profs.reduce((n, p) => n + p.sans.length, 0);
    const total = profs.reduce((n, p) => n + p.largeur * p.hauteur - p.sans.length, 0);
    const miniSens = (sens) => dessinerCasier({ id: "", nom: "", parent_id: 1, profondeurs: [{ largeur: sens.startsWith("allonge") && !sens.startsWith("allonge_alterne") ? 1 : 2, hauteur: 1, empilement: "aligne", sens }] }, { apercu: true });
    const mini = (emp) => dessinerCasier({ id: "", nom: "", parent_id: 1, profondeurs: [{ largeur: 2, hauteur: 2, empilement: emp }] }, { apercu: true });
    zone.innerHTML = `<div class="configurateur">
      <div class="apercu-disposition" aria-hidden="true">${dessinerCasier({ id: "", nom: "", parent_id: 1, profondeurs: profs }, { apercu: true, eclate: true })}</div>
      <div class="total-places"><b>${total}</b> ${total > 1 ? "places" : "place"} dans ce casier${retires ? ` · ${pluriel(retires, "emplacement retiré", "emplacements retirés")}` : ""}</div>
      <div class="outil-gomme">
        <button type="button" class="bouton petit${gomme ? " actif" : ""}" data-gomme aria-pressed="${gomme}">${ic(gomme ? "fermer" : "poubelle")} ${gomme ? "Terminé" : "Retirer des emplacements"}</button>
        ${retires ? `<button type="button" class="bouton petit discret" data-remettre>Tout remettre</button>` : ""}
        ${gomme ? `<p class="muted petit-texte">Touchez les places qui n'existent pas dans votre casier (coins d'un casier en diagonale, montant…) ; touchez-les à nouveau pour les remettre.</p>` : ""}
      </div>
      <div class="onglets-profondeur" role="tablist" aria-label="Profondeurs">${profs.map((p, i) =>
        `<button type="button" role="tab" aria-selected="${i === actuel}" data-prof="${i}" class="${i === actuel ? "actif" : ""}">Profondeur ${i + 1} · ${noms[i]}</button>`).join("")}
        ${profs.length < PROFONDEURS_MAX ? `<button type="button" data-ajout-prof>${ic("plus")} Rang derrière</button>` : ""}</div>
      <div>
        <div class="reglage-ligne"><div class="libelle"><b>Largeur</b><span>bouteilles côte à côte</span></div>${pas("largeur", prof.largeur)}</div>
        <div class="reglage-ligne"><div class="libelle"><b>Hauteur</b><span>bouteilles empilées les unes sur les autres</span></div>${pas("hauteur", prof.hauteur)}</div>
        <div class="reglage-ligne" style="display:block"><div class="libelle" style="margin-bottom:10px"><b>Sens des bouteilles</b>
          <span>comment elles sont posées dans ce rang</span></div>
          <div class="sens-choix" role="radiogroup" aria-label="Sens des bouteilles">${Object.entries(SENS).map(([cle, l]) =>
            `<button type="button" role="radio" aria-checked="${prof.sens === cle}" data-sens="${cle}" class="${prof.sens === cle ? "actif" : ""}"><span class="mini">${miniSens(cle)}</span><b>${l}</b><small>${SENS_AIDE[cle]}</small></button>`).join("")}</div></div>
        <div class="reglage-ligne" style="display:block"><div class="libelle" style="margin-bottom:10px"><b>Empilement</b>
          <span>${allonge(prof) ? "les bouteilles allongées s'empilent droites" : prof.hauteur > 1 ? "comment chaque étage repose sur celui du dessous" : "à choisir dès 2 bouteilles de hauteur"}</span></div>
          <div class="empilements" role="radiogroup" aria-label="Empilement">${Object.entries(EMPILEMENTS).map(([k, l]) =>
            `<button type="button" role="radio" aria-checked="${prof.empilement === k}" data-emp="${k}" class="${prof.empilement === k ? "actif" : ""}" ${prof.hauteur < 2 || allonge(prof) ? "disabled" : ""}><span class="mini">${mini(k)}</span>${l}</button>`).join("")}</div></div>
        ${profs.length > 1 ? `<button type="button" class="bouton petit discret" data-suppr-prof style="margin-top:6px">${ic("poubelle")} Supprimer la profondeur ${actuel + 1}</button>` : ""}
      </div></div>`;
    // l'aperçu tient dans la largeur disponible (téléphone)
    const ap = $(".apercu-disposition", zone), plan = $(".plan", ap);
    const dispo = ap.clientWidth - 32, besoin = plan.offsetWidth;
    if (dispo > 0 && besoin > dispo) ap.style.setProperty("--case", `${Math.max(14, Math.floor(52 * dispo / besoin))}px`);
    // la profondeur réglée ressort dans l'aperçu
    if (profs.length > 1) $$(`.apercu-disposition .case-cave[data-p="${actuel + 1}"]`, zone).forEach((b) => b.classList.add("actuelle"));
    ap.classList.toggle("mode-gomme", gomme);
  };
  zone.addEventListener("click", (e) => {
    // mode gomme : une place de l'aperçu touchée est retirée (ou remise)
    const place = gomme && e.target.closest(".apercu-disposition .case-cave");
    if (place) {
      const p = profs[+place.dataset.p - 1], etage = +place.dataset.etage, col = +place.dataset.col;
      const i = p.sans.findIndex(([e2, c2]) => e2 === etage && c2 === col);
      if (i >= 0) p.sans.splice(i, 1);
      else if (p.sans.length < p.largeur * p.hauteur - 1) p.sans.push([etage, col]);
      rendre();
      return;
    }
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    if ("gomme" in b.dataset) { gomme = !gomme; rendre(); return; }
    if ("remettre" in b.dataset) { profs.forEach((p) => { p.sans = []; }); rendre(); return; }
    const prof = profs[actuel];
    if (b.dataset.prof) actuel = +b.dataset.prof;
    else if (b.dataset.plus) prof[b.dataset.plus] = Math.min(50, prof[b.dataset.plus] + 1);
    else if (b.dataset.moins) prof[b.dataset.moins] = Math.max(1, prof[b.dataset.moins] - 1);
    else if (b.dataset.emp) prof.empilement = b.dataset.emp;
    else if (b.dataset.sens) prof.sens = b.dataset.sens;
    else if ("ajoutProf" in b.dataset) { profs.push({ ...profs[profs.length - 1], sans: [] }); actuel = profs.length - 1; }
    else if ("supprProf" in b.dataset) { profs.splice(actuel, 1); actuel = Math.max(0, actuel - 1); }
    else return;
    rendre();
  });
  rendre();
  return { valeur: () => ({ profondeurs: profs.map((p) => ({ ...p, sans: p.sans.map((e) => [...e]) })) }) };
}

/** Choix des emplacements sur le plan, dans un formulaire : la cave choisie s'affiche, on touche les places libres. */
function selecteurEmplacements(select, zone, { quantite, couleur }) {
  let choisis = [];
  let cave = null;
  const max = () => Math.max(1, +quantite() || 1);
  const resume = () => {
    const n = max();
    const info = $(".choix-info", zone);
    if (!info) return;
    info.innerHTML = choisis.length
      ? `${pluriel(choisis.length, "emplacement choisi", "emplacements choisis")} sur ${n}${choisis.length < n ? ` : touchez-en ${n - choisis.length > 1 ? "d'autres" : "un autre"}, ou les ${n - choisis.length > 1 ? "suivantes iront" : "suivante ira"} dans les places libres` : ""}.`
      : `Touchez ${n > 1 ? `les ${n} emplacements` : "l'emplacement"} où vous rangez ${n > 1 ? "les bouteilles" : "la bouteille"}${n > 1 ? " (ou un seul : les suivantes iront dans les places libres)" : ""}.`;
  };
  const marquer = () => {
    // une place choisie prend l'aspect de la bouteille qu'on y range
    const a = Bouteilles.couchee({ couleur: couleur() || "rouge" });
    $$(".case-cave:not(.pleine)", zone).forEach((b) => {
      const pris = choisis.some((e) => e.cave_id === +b.dataset.k && e.rangee === +b.dataset.r && e.colonne === +b.dataset.c);
      b.classList.toggle("choisie", pris);
      b.style.color = pris ? a.verre : "";
      b.style.setProperty("--capsule", pris ? a.capsule : "");
      $("use", b).setAttribute("href", "#" + (pris ? a.symbole : "bouteille-couchee") + (b.dataset.sfx || ""));
      b.setAttribute("aria-pressed", pris ? "true" : "false");
    });
    resume();
  };
  const afficher = async () => {
    choisis = [];
    zone.innerHTML = "";
    const id = +select.value;
    if (!id) return;
    cave = await api("GET", `caves/${id}`);
    if (!cave.capacite) { zone.innerHTML = `<p class="muted petit-texte" style="margin:0">Cave sans plan : les bouteilles y seront rangées en vrac.</p>`; return; }
    const dispo = disposerCasiers(cave);
    // mêmes repères que sur le plan de la cave : nom du casier, sinon « Rangée 2 » quand il y en a plusieurs
    const numeros = numerosCasiers(dispo);
    const titre = (k) => titreCasier(k) || (dispo.length > 1 ? `Rangée ${numeros.get(k.id)}` : "");
    zone.innerHTML = `<p class="choix-info petit-texte"></p>
      <div class="plan-conteneur">${grilleCasiers(dispo, (k) => `
        <div class="casier-bloc${k.refrigere ? " refrigere" : ""}">
          ${titre(k) ? `<div class="casier-titre"><span>${esc(titre(k))}</span></div>` : ""}
          ${dessinerCasier(k, { choix: true, eclate: true })}</div>`)}</div>`;
    $$(".case-cave:not(.pleine)", zone).forEach((b) => b.addEventListener("click", () => {
      const e = { cave_id: +b.dataset.k, rangee: +b.dataset.r, colonne: +b.dataset.c };
      const i = choisis.findIndex((x) => x.cave_id === e.cave_id && x.rangee === e.rangee && x.colonne === e.colonne);
      if (i >= 0) choisis.splice(i, 1);
      else if (choisis.length < max()) choisis.push(e);
      else if (max() === 1) choisis = [e];  // une seule bouteille : on déplace le choix
      else return toast(`Déjà ${pluriel(max(), "emplacement")} choisi${max() > 1 ? "s" : ""} : augmentez le nombre de bouteilles ou retirez-en un`, true);
      marquer();
    }));
    marquer();
  };
  // la dernière cave choisie (ou la première qui a de la place) est proposée d'office : le plan s'ouvre tout de suite
  const CLE = "tessvine-cave-rangement";
  select.addEventListener("change", () => {
    try { localStorage.setItem(CLE, select.value); } catch { /* navigation privée */ }
    afficher().catch((err) => toast(err.message, true));
  });
  if (!select.value) {
    let memo = null;
    try { memo = localStorage.getItem(CLE); } catch { /* navigation privée */ }
    const options = [...select.options].filter((o) => o.value);
    const libre = (o) => o.dataset.libre !== "0";
    const choix = memo === "" ? null : (options.find((o) => o.value === memo && libre(o)) || options.find(libre));
    if (choix) { select.value = choix.value; afficher().catch(() => {}); }
  }
  return {
    valeur: () => choisis.slice(0, max()),
    rafraichir: () => { choisis = choisis.slice(0, max()); marquer(); },
  };
}

/** Place les casiers (cave + étagères) sur une grille : chaque étagère se pose à côté de son casier de référence. */
function disposerCasiers(cave) {
  const casiers = [cave, ...cave.etageres];
  const pos = new Map([[cave.id, [0, 0]]]);
  const occupe = new Set(["0,0"]);
  const pas = { bas: [0, 1], haut: [0, -1], gauche: [-1, 0], droite: [1, 0] };
  let restants = cave.etageres.slice();
  for (let tour = 0; restants.length && tour < 50; tour++) {
    restants = restants.filter((e) => {
      const refId = casiers.some((x) => x.id === e.ref_id) ? e.ref_id : cave.id;
      const ref = pos.get(refId);
      if (!ref) return true;  // son casier de référence n'est pas encore placé
      const [dx, dy] = pas[e.position] || pas.bas;
      let [x, y] = [ref[0] + dx, ref[1] + dy];
      while (occupe.has(`${x},${y}`)) { x += dx; y += dy; }
      pos.set(e.id, [x, y]);
      occupe.add(`${x},${y}`);
      return false;
    });
  }
  const xs = [...pos.values()].map((p) => p[0]), ys = [...pos.values()].map((p) => p[1]);
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  return casiers.filter((c) => pos.has(c.id)).map((c) => ({ casier: c, col: pos.get(c.id)[0] - x0 + 1, rang: pos.get(c.id)[1] - y0 + 1 }));
}

/** Assemble les casiers en colonnes (de gauche à droite), empilés de haut en bas dans chaque colonne. */
/** Numéro de chaque casier (« Rangée 1, 2… »), de gauche à droite puis de haut en bas. */
const numerosCasiers = (dispo) => new Map(dispo.slice().sort((a, b) => a.col - b.col || a.rang - b.rang).map((d, i) => [d.casier.id, i + 1]));

function grilleCasiers(dispo, bloc) {
  const colonnes = {};
  dispo.forEach((d) => { (colonnes[d.col] = colonnes[d.col] || []).push(d); });
  return `<div class="casiers">${Object.keys(colonnes).sort((a, b) => a - b).map((x) =>
    `<div class="colonne-casiers">${colonnes[x].sort((a, b) => a.rang - b.rang).map((d) => bloc(d.casier)).join("")}</div>`).join("")}</div>`;
}

const sansAccent = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const memoire = {
  lire(cle) { try { return localStorage.getItem(cle); } catch { return null; } },
  ecrire(cle, v) { try { v == null ? localStorage.removeItem(cle) : localStorage.setItem(cle, String(v)); } catch { /* navigation privée */ } },
};
// groupes de surlignage par garde
const GROUPES_GARDE = [
  { cle: "vite", libelle: "À boire vite", statuts: ["urgent", "depasse"], teinte: "var(--s-urgent)" },
  { cle: "prets", libelle: "Prêts à boire", statuts: ["a_boire", "apogee", "declin"], teinte: "var(--s-a_boire)" },
  { cle: "garder", libelle: "À garder", statuts: ["trop_jeune"], teinte: "var(--s-trop_jeune)" },
];
const ZOOMS = [34, 40, 46, 52, 58, 66, 76, 88];

async function pageCaves(main, id, params) {
  const hashPlan = location.hash;
  rangement = null;  // retour au plan : on abandonne un rangement commencé
  const toutes = await api("GET", "caves");
  if (location.hash !== hashPlan) return;
  const caves = toutes.filter((c) => !c.parent_id);
  if (!id && caves.length) { location.replace(`#/caves/${caves[0].id}${params ? "?" + params : ""}`); return; }
  const onglets = caves.length > 1 ? `<nav class="onglets" aria-label="Caves">${caves.map((c) => `<a href="#/caves/${c.id}" class="${c.id === id ? "actif" : ""}">${esc(c.nom)} <span class="muted">${c.bouteilles}</span></a>`).join("")}</nav>` : "";
  const entete = enTete("Votre cave", "Plan de cave", `<button class="bouton" id="nouvelle">${ic("plus")} Nouvelle cave</button>`);
  if (!caves.length) {
    main.innerHTML = entete + `<div class="carte vide"><p>Décrivez votre cave : une armoire à vin, un casier, une pièce…<br>Indiquez la disposition de vos bouteilles pour obtenir un plan où chaque bouteille a sa place, ou choisissez un rangement libre.</p></div>`;
    $("#nouvelle", main).onclick = () => dialogueCave();
    return;
  }
  const [c, aRanger] = await Promise.all([api("GET", `caves/${id}`), api("GET", "bouteilles/non-rangees")]);
  if (location.hash !== hashPlan) return;
  if (c.parent_id) { location.replace(`#/caves/${c.parent_id}${params ? "?" + params : ""}`); return; }  // lien vers une étagère
  const casiers = [c, ...c.etageres];
  const toutesBouteilles = casiers.flatMap((x) => x.bouteilles);
  const parId = new Map(toutesBouteilles.map((b) => [b.id, b]));
  const casierDe = (b) => casiers.find((x) => x.id === b.cave_id) || c;
  const surligne = +new URLSearchParams(params).get("vin") || null;
  const capacite = casiers.reduce((n, x) => n + x.capacite, 0);
  const rangees = toutesBouteilles.filter((b) => b.rangee);
  const occupees = rangees.length;

  const disposition = c.capacite ? disposerCasiers(c) : [];
  const plusieurs = disposition.length > 1;
  const numeros = numerosCasiers(disposition);
  const blocCasier = (k) => {
    const pleines = k.bouteilles.filter((b) => b.rangee).length;
    const taux = `<span class="casier-taux" title="Emplacements occupés">${pleines}/${k.capacite}</span>`;
    const modifier = `<button class="modifier-etagere" type="button" ${k.parent_id ? `data-modifier-etagere="${k.id}"` : "data-modifier-casier"} aria-label="Modifier ${esc(nomCasier(k))}" title="Régler la disposition de ${esc(nomCasier(k))}">✎ Régler</button>`;
    const froid = (k.refrigere ? `<span class="froid-titre" title="Cave électrique : places libres signalées" aria-label="Cave réfrigérée">❄</span>${puceFiltre(k)}` : "")
      + (k.couleurs ? `<span class="casier-couleurs" title="Vins prévus pour ce casier">${k.couleurs.split(",").map((x) => `<span class="pastille ${esc(x)}"></span>`).join("")}</span>` : "");
    // une étiquette par casier (comme « 3A ») : la toucher met ce casier en avant et éclate ses rangs de derrière
    const nbProf = profondeursDe(k).length;
    const selectionnable = plusieurs || nbProf > 1;
    const libelle = titreCasier(k) || (plusieurs ? `Rangée ${numeros.get(k.id)}` : "Casier");
    const puceCasier = selectionnable ? `<button type="button" class="choisir-casier" data-selection="${k.id}" aria-pressed="false"
      title="Voir ce casier de près${nbProf > 1 ? " : ses rangs s'écartent pour montrer les bouteilles de derrière" : ""}">${esc(libelle)}${nbProf > 1 ? `<span class="nb-rangs">${nbProf} rangs</span>` : ""}</button>` : "";
    const tete = selectionnable ? `<div class="casier-titre">${puceCasier}${froid}${taux}${modifier}</div>`
      : titreCasier(k) ? `<div class="casier-titre"><span>${esc(titreCasier(k))}</span>${froid}${taux}${modifier}</div>`
      : `<div class="casier-coin">${froid}${modifier}</div>`;
    return `<div class="casier-bloc${k.refrigere ? " refrigere" : ""}" data-casier-bloc="${k.id}">${tete}${dessinerCasier(k, { surligne })}</div>`;
  };

  // puces de surlignage : couleurs puis gardes présentes dans cette cave
  const compte = (f) => rangees.filter(f).length;
  const puce = (type, cle, libelle, icone, n) => `<button type="button" class="puce" data-type="${type}" data-cle="${esc(cle)}" aria-pressed="false">${icone}${esc(libelle)} <span class="n">${n}</span></button>`;
  const puces = [
    ...Object.entries(REF.couleurs).map(([k, l]) => {
      const n = compte((b) => b.couleur === k);
      if (!n) return "";
      const a = Bouteilles.couchee({ couleur: k });
      return puce("couleur", k, l, `<svg class="leg" aria-hidden="true" style="color:${a.verre};--capsule:${a.capsule}"><use href="#${a.symbole}"/></svg>`, n);
    }),
    ...GROUPES_GARDE.map((g) => {
      const n = compte((b) => g.statuts.includes(b.statut));
      return n ? puce("garde", g.cle, g.libelle, `<span class="pastille" style="background:${g.teinte}"></span>`, n) : "";
    }),
  ].join("");
  const vueMemo = memoire.lire("tessvine-plan-vue") === "liste" ? "liste" : "plan";
  const outils = disposition.length ? `<div class="plan-outils">
      <label class="recherche">${ic("recherche")}<input type="search" id="plan-recherche" placeholder="Trouver une bouteille : nom, millésime, B4…" aria-label="Rechercher dans la cave" autocomplete="off"></label>
      <div class="groupe-boutons" role="group" aria-label="Zoom du plan">
        <button type="button" data-zoom="-1" aria-label="Réduire" title="Réduire">${ic("moins")}</button>
        <button type="button" data-zoom="ajuster" aria-label="Ajuster à l'écran" title="Ajuster à l'écran">${ic("ajuster")}</button>
        <button type="button" data-zoom="1" aria-label="Agrandir" title="Agrandir">${ic("plus")}</button></div>
      <div class="groupe-boutons" role="group" aria-label="Affichage">
        <button type="button" data-vue="plan" class="${vueMemo === "plan" ? "actif" : ""}" aria-pressed="${vueMemo === "plan"}">${ic("cave")} Plan</button>
        <button type="button" data-vue="liste" class="${vueMemo === "liste" ? "actif" : ""}" aria-pressed="${vueMemo === "liste"}">${ic("liste")} Liste</button></div>
      <span class="resultat-surlignage" id="resultat-surlignage" aria-live="polite"></span>
      ${puces ? `<div class="puces plan-puces" role="group" aria-label="Mettre en évidence">${puces}</div>` : ""}
    </div>` : "";
  const listeCasiers = () => disposition.map(({ casier: k }) => {
    const bs = k.bouteilles.filter((b) => b.rangee).sort((a, b) => a.rangee - b.rangee || a.colonne - b.colonne);
    return `<section><h3>${esc(nomCasier(k))}${k.refrigere ? ` <span class="froid-titre">❄</span>` : ""} <span class="casier-taux">${bs.length}/${k.capacite}</span></h3>
      ${bs.length ? `<ul class="liste">${bs.map((b) => `<li data-b="${b.id}" role="button" tabindex="0" class="${b.vin_id === surligne ? "surligne" : ""}">
        <span class="position">${positionCase(b)}</span><span class="mini-bouteille">${bouteilleSVG(b, "silhouette")}</span>
        <div class="grandit"><span class="titre">${titreVin(b)}</span><div class="muted petit-texte tronque">${esc([b.appellation, b.domaine].filter(Boolean).join(" · ")) || "&nbsp;"}</div></div>
        ${badgeStatut(b.statut)}</li>`).join("")}</ul>` : `<p class="muted petit-texte">Aucune bouteille.</p>`}</section>`;
  }).join("");
  const plan = disposition.length ? `${outils}
    <div class="plan-conteneur" id="plan-conteneur"${vueMemo === "liste" ? " hidden" : ""}>${grilleCasiers(disposition, blocCasier)}</div>
    <div class="vue-liste" id="vue-liste"${vueMemo === "plan" ? " hidden" : ""}>${listeCasiers()}</div>
    <div class="legende"><span><span class="alerte-pt">!</span> à boire vite ou dépassé</span><span>◌ emplacement libre : touchez-le pour y ranger une bouteille</span>${casiers.some((k) => k.refrigere) ? `<span><span class="froid-titre">❄</span> cave électrique</span>` : ""}</div>` : "";

  let bandeau = "";
  if (surligne) {
    const vin = await api("GET", `vins/${surligne}`).catch(() => null);
    if (location.hash !== hashPlan) return;
    if (vin) {
      const ici = toutesBouteilles.filter((b) => b.vin_id === surligne);
      const ailleurs = {};
      vin.bouteilles.filter((b) => b.cave_racine && b.cave_racine !== c.id).forEach((b) => { ailleurs[b.cave_racine] = ailleurs[b.cave_racine] || { nom: b.cave_nom, n: 0 }; ailleurs[b.cave_racine].n++; });
      const positions = ici.filter((b) => b.rangee).map((b) => `<span class="position">${plusieurs && b.cave_id !== c.id ? esc(nomCasier(casierDe(b))) + " · " : ""}${positionCase(b)}</span>`).join(" ");
      bandeau = `<div class="carte bandeau-localisation" role="status">${ICONE_LOCALISER}
        <div class="grandit"><b>${titreVin(vin)}</b><div class="muted petit-texte" style="margin-top:3px;display:flex;flex-wrap:wrap;gap:6px;align-items:center">${ici.length ? `${pluriel(ici.length, "bouteille")} ${ici.length > 1 ? "clignotent" : "clignote"} dans cette cave ${positions}` : "Aucune bouteille dans cette cave"}${Object.entries(ailleurs).map(([cid, a]) => ` · <a href="#/caves/${cid}?vin=${vin.id}">${pluriel(a.n, "autre")} dans ${esc(a.nom)}</a>`).join("")}</div></div>
        <a class="bouton petit" href="#/vins/${vin.id}">Fiche</a><a class="bouton petit" href="#/caves/${c.id}">Arrêter</a></div>`;
    }
  }
  const vrac = c.bouteilles.filter((b) => !b.rangee);
  const groupesVrac = {};
  vrac.forEach((b) => { groupesVrac[b.vin_id] = groupesVrac[b.vin_id] || { ...b, n: 0 }; groupesVrac[b.vin_id].n++; });
  const pourcent = capacite ? Math.round(100 * occupees / capacite) : 0;
  main.innerHTML = entete + onglets + bandeau + `
    <section class="carte">
      <div class="cave-tete"><div>
        <h2>${esc(c.nom)}</h2>
        <div class="remplissage">${capacite ? `<span class="jauge" aria-hidden="true"><span style="width:${pourcent}%"></span></span>${occupees} / ${capacite} emplacements occupés${plusieurs ? ` · ${pluriel(disposition.length, "casier")}` : ` · ${c.rangees} rangées × ${c.colonnes} colonnes`}` : pluriel(c.bouteilles.length, "bouteille") + " (rangement libre)"}</div>
        ${c.description ? `<p class="muted petit-texte" style="margin:6px 0 0">${esc(c.description)}</p>` : ""}</div>
        <div class="actions">${c.capacite ? `<button class="bouton petit" id="etagere">${ic("plus")} Rangée</button>` : ""}<button class="bouton petit" id="modifier">${ic("crayon")} Modifier</button><button class="bouton petit discret" id="supprimer" title="Supprimer la cave">${ic("poubelle")}<span class="seul-texte">Supprimer</span></button></div></div>
      <section class="climat-cave" aria-labelledby="titre-climat-cave">
        <div class="climat-cave-tete"><h3 id="titre-climat-cave">Climat de la cave</h3>
        <button class="bouton petit" id="regler-capteurs" type="button">${ic("thermometre")} Configurer les capteurs</button></div>
        <div id="climat-cave" aria-live="polite"></div>
      </section>
      ${aRanger.length ? `<p style="margin:0 0 14px"><button type="button" class="pastille-ranger" id="voir-a-ranger">${ic("boite")} ${pluriel(aRanger.length, "bouteille non rangée", "bouteilles non rangées")} <span aria-hidden="true">›</span></button></p>` : ""}
      <div id="mode-deplacement" hidden><span class="grandit" id="texte-deplacement">Choisissez l'emplacement de destination…</span> ${c.capacite ? "" : `<label class="nb-ici" id="nb-ici-l" hidden>Combien <input type="number" id="nb-ici" min="1" value="1"></label> <button class="bouton petit primaire" id="deplacer-ici">Ranger ici</button> `}<button class="bouton petit" id="annuler-depl">Annuler</button></div>
      ${plan}
      ${vrac.length ? `<h3 style="margin-top:24px">${c.capacite ? "Sans emplacement précis" : "Bouteilles"}</h3><ul class="liste">${Object.values(groupesVrac).map((b) =>
        `<li class="${b.vin_id === surligne ? "surligne" : ""}"><span class="mini-bouteille">${bouteilleSVG(b, "silhouette")}</span><a class="grandit titre" href="#/vins/${b.vin_id}">${titreVin(b)}</a>${badgeStatut(b.statut)}<span class="qte">×${b.n}</span><button type="button" class="bouton petit deplacer-vrac" data-deplacer-vrac="${b.id}" title="Déplacer une bouteille vers une autre cave">${ic("deplacer")} Déplacer</button></li>`).join("")}</ul>` : ""}
      ${!c.bouteilles.length && !c.capacite ? `<p class="muted">Aucune bouteille. Ajoutez-en depuis la fiche d'un vin.</p>` : ""}
    </section>`;
  $("#nouvelle", main).onclick = () => dialogueCave();
  // « Modifier » ouvre le réglage complet du casier principal (nom, disposition, rangs derrière) quand la cave a un plan
  $("#modifier", main).onclick = () => { const b = $("[data-modifier-casier]", main); b ? b.click() : dialogueCave(c); };
  const boutonEtagere = $("#etagere", main);
  if (boutonEtagere) boutonEtagere.onclick = () => dialogueEtagere(c);
  const boutonCasier = $("[data-modifier-casier]", main);
  if (boutonCasier) boutonCasier.onclick = () => dialogue(`<span class="surtitre">Plan de cave</span><h2>${esc(nomCasier(c))}</h2>
    <div class="form"><label class="large">Nom de la cave<input name="nom" required value="${esc(c.nom)}"></label>
      <label class="large">Description<input name="description" value="${esc(c.description || "")}" placeholder="Température, emplacement…"></label>
      <label class="large">Nom du casier (facultatif)<input name="nom_casier" maxlength="60" value="${esc(c.nom_casier || "")}" placeholder="Cave électrique, armoire du garage…"></label>
      <p class="large muted petit-texte" style="margin:0">Affiché au-dessus du casier et dans les alertes de place libre.</p>
      <label class="large">Est-ce une cave électrique (réfrigérée) ?<select name="refrigere" required>
        <option value=""${c.refrigere === undefined ? " selected" : ""} disabled>Choisir…</option>
        <option value="1"${c.refrigere ? " selected" : ""}>Oui : je serai prévenu des places libres</option>
        <option value="0"${c.refrigere === 0 ? " selected" : ""}>Non : étagère ou casier non refroidi</option></select></label>
      ${champCouleurs(c.couleurs)}
      <div class="large"><h3 style="margin:6px 0 10px">Disposition des bouteilles</h3><div id="config-disposition"></div></div></div>
    <div class="actions"><button class="bouton" data-fermer>Annuler</button><button class="bouton primaire" type="submit">Enregistrer</button></div>`,
  { large: true, onSubmit: async (data, form) => {
    await api("PUT", `caves/${c.id}`, { nom: data.nom, description: data.description, nom_casier: data.nom_casier, refrigere: data.refrigere,
      couleurs: couleursCochees(form), disposition: configCasier.valeur() });
    toast("Casier modifié");
    route();
  } });
  let configCasier = null;
  if (boutonCasier) boutonCasier.addEventListener("click", () => { configCasier = configurateurDisposition($("#config-disposition"), profondeursDe(c)); });
  $$("[data-filtre-cave]", main).forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    const k = casiers.find((x) => x.id === +b.dataset.filtreCave);
    dialogueFiltre(k.id, nomCasier(k));
  }));
  $$("[data-modifier-etagere]", main).forEach((b) => { b.onclick = () => dialogueEtagere(c, c.etageres.find((e) => e.id === +b.dataset.modifierEtagere)); });
  $("#supprimer", main).onclick = async () => {
    const n = toutesBouteilles.length;
    if (await confirmer(`Supprimer « ${c.nom} »${c.etageres.length ? ` et ses ${pluriel(c.etageres.length, "étagère")}` : ""} ? Ses ${n} bouteille(s) resteront dans votre inventaire, sans emplacement.`, "Supprimer")) {
      await api("DELETE", `caves/${c.id}`);
      location.hash = "#/caves";
    }
  };

  /* --- déplacer / ranger une bouteille : les places libres s'allument */
  let deplacement = null;
  const finDeplacement = () => {
    $$(".case-cave.surligne, .liste li.surligne", main).forEach((x) => x.classList.remove("surligne"));
    deplacement = null;
    boutonADeplacer = null;
    serieADeplacer = [];
    $("#mode-deplacement", main).hidden = true;
    $$(".case-cave.cible", main).forEach((x) => x.classList.remove("cible"));
  };
  $("#annuler-depl", main).onclick = finDeplacement;
  const ici = $("#deplacer-ici", main);
  if (ici) ici.onclick = async () => {
    try {
      const n = Math.min(1 + serieADeplacer.length, Math.max(1, +($("#nb-ici", main)?.value) || 1));
      const ids = [deplacement, ...serieADeplacer.slice(0, n - 1).map((b) => b.id)];
      for (const b of ids) await api("PUT", `bouteilles/${b}`, { cave_id: c.id });
      toast(ids.length > 1 ? `${ids.length} bouteilles rangées dans ${c.nom}` : `Bouteille rangée dans ${c.nom}`);
      serieADeplacer = serieADeplacer.slice(n - 1);
      boutonADeplacer = serieADeplacer.shift() || null;
      route();
    } catch (err) { toast(err.message, true); finDeplacement(); }
  };
  const commencerRangement = (b, defiler = true) => {
    if (b.cave_id && !b.cave_nom) b = { ...b, cave_nom: b.cave_id === c.id ? c.nom : nomCasier(casierDe(b)) };
    deplacement = b.id;
    boutonADeplacer = b;
    // la bouteille à déplacer clignote (seule), qu'elle soit sur ce plan ou dans la liste en vrac
    $$(".case-cave.surligne, .liste li.surligne", main).forEach((x) => x.classList.remove("surligne"));
    const source = $(`.case-cave[data-b="${b.id}"]`, main) || $(`[data-deplacer-vrac="${b.id}"]`, main)?.closest("li");
    source?.classList.add("surligne");
    if (source && !defiler) requestAnimationFrame(() => source.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" }));
    if (!capacite) {  // rangement libre : pas d'emplacement à toucher, on range dans la cave
      const dejaIci = b.cave_id === c.id;
      if (ici) ici.hidden = dejaIci;
      $("#texte-deplacement", main).innerHTML = dejaIci
        ? `Ouvrez la cave de destination (onglets ci-dessus) pour y déplacer <b>${titreVin(b)}</b>.`
        : `Ranger <b>${titreVin(b)}</b>${b.cave_nom ? ` (actuellement dans ${esc(b.cave_nom)}${b.rangee ? ", " + positionCase(b) : ""})` : ""} dans <b>${esc(c.nom)}</b>.`;
      const nb = $("#nb-ici-l", main);
      if (nb) {
        nb.hidden = dejaIci || !serieADeplacer.length;
        const champ = $("input", nb);
        champ.max = champ.value = 1 + serieADeplacer.length;
      }
      $("#mode-deplacement", main).hidden = false;
      return;
    }
    $("#texte-deplacement", main).innerHTML = `Touchez l'emplacement libre où ranger <b>${titreVin(b)}</b>${b.rangee ? ` (actuellement en ${b.cave_id !== c.id && b.cave_nom ? esc(b.cave_nom) + ", " : ""}${positionCase(b)})` : ""}.`
      + (serieADeplacer.length ? ` <span class="muted">Encore ${pluriel(serieADeplacer.length, "bouteille")} de ce vin à la suite.</span>` : "")
      + (caves.length > 1 ? ` <span class="muted">Pour une autre cave, ouvrez son onglet ci-dessus.</span>` : "");
    $("#mode-deplacement", main).hidden = false;
    if (vueListe && !vueListe.hidden) changerVue("plan");
    $$(".case-cave:not(.pleine)", main).forEach((x) => x.classList.add("cible"));
    if (defiler) $("#mode-deplacement", main).scrollIntoView({ behavior: "smooth", block: "start" });
  };
  $$("[data-deplacer-vrac]", main).forEach((bt) => { bt.onclick = () => {
    const b = parId.get(+bt.dataset.deplacerVrac);
    serieADeplacer = vrac.filter((x) => x.vin_id === b.vin_id && x.id !== b.id);  // tout le carton peut suivre
    commencerRangement(b);
  }; });
  const voirARanger = () => {
    const groupes = {};
    aRanger.forEach((b) => { groupes[b.vin_id] = groupes[b.vin_id] || { ...b, ids: [] }; groupes[b.vin_id].ids.push(b); });
    const d = dialogue(`<span class="surtitre">À ranger</span><h2>Bouteilles non rangées</h2>
      <p class="muted petit-texte">${pluriel(aRanger.length, "bouteille")} sans emplacement sur un plan.${capacite ? " Touchez « Ranger » puis les emplacements voulus : les bouteilles d'un même vin se rangent à la suite." : ""}</p>
      <ul class="a-ranger-liste">${Object.values(groupes).map((g) => `<li>
        <div class="etiquette">${vignetteVin(g, "mini", `Étiquette de ${g.nom}`)}</div>
        <div class="grandit"><b>${titreVin(g)}</b>
          <div class="muted petit-texte">${esc([g.appellation, g.domaine].filter(Boolean).join(" · ")) || "&nbsp;"}</div>
          <div class="muted petit-texte">${g.ids[0].cave_nom ? `En vrac dans ${esc(g.ids[0].cave_nom)}` : "Hors cave"} · ×${g.ids.length}</div></div>
        <button type="button" class="bouton petit primaire" data-ranger="${g.ids[0].id}">Ranger</button></li>`).join("")}</ul>`, { large: true });
    $$("[data-ranger]", d).forEach((bt) => bt.onclick = () => {
      d.close();
      const b = aRanger.find((x) => x.id === +bt.dataset.ranger);
      serieADeplacer = aRanger.filter((x) => x.vin_id === b.vin_id && x.id !== b.id);
      commencerRangement(b);
    });
  };
  const boutonARanger = $("#voir-a-ranger", main);
  if (boutonARanger) boutonARanger.onclick = voirARanger;

  /* --- fiche d'une bouteille du plan */
  const ouvrirBouteille = (b) => {
    const k = casierDe(b);
    const vin = { id: b.vin_id, nom: b.nom, millesime: b.millesime, stock: 1 };
    const garde = b.garde_debut || b.garde_fin ? `<span class="muted petit-texte">à boire ${b.garde_debut || "…"} – ${b.garde_fin || "…"}</span>` : "";
    const d = dialogue(`<div class="dialogue-bouteille">
        <div class="art">${b.a_photo ? `<img src="${urlPhoto({ id: b.vin_id, updated_at: b.updated_at })}" alt="Étiquette de ${esc(b.nom)}">` : bouteilleSVG(b, "moyen")}</div>
        <div>
          ${b.appellation || b.region ? `<span class="surtitre">${esc(b.appellation || b.region)}</span>` : ""}
          <h2>${titreVin(b)}</h2>
          ${b.domaine ? `<div class="muted" style="font:italic 500 1.12rem var(--serif)">${esc(b.domaine)}</div>` : ""}
          <div class="lieu"><span class="position">${positionCase(b)}</span>${esc(nomCasier(k))}${k.refrigere ? ` <span class="froid-titre">❄</span>` : ""}</div>
          <div class="actions" style="margin:0;gap:10px">${badgeStatut(b.statut)}${garde}</div>
        </div></div>
      <div class="actions" style="justify-content:flex-start">
        <button class="bouton primaire" type="button" data-action="sortir">${ic("soir")} Déguster / sortir</button>
        <button class="bouton" type="button" data-action="deplacer">${ic("deplacer")} Déplacer</button>
        <a class="bouton" href="#/vins/${b.vin_id}" data-action="fiche">${ic("fiche")} Fiche du vin</a></div>`);
    $("[data-action=sortir]", d).onclick = () => { d.close(); dialogueSortie(vin, b.id, () => route()); };
    $("[data-action=fiche]", d).onclick = () => d.close();
    $("[data-action=deplacer]", d).onclick = () => { d.close(); commencerRangement(b); };
  };

  $$(".case-cave", main).forEach((bouton) => bouton.addEventListener("click", async () => {
    const k = casiers.find((x) => x.id === +bouton.dataset.k);
    if (bouton.dataset.b) ouvrirBouteille(parId.get(+bouton.dataset.b));
    else if (deplacement) {
      try {
        await api("PUT", `bouteilles/${deplacement}`, { cave_id: k.id, rangee: +bouton.dataset.r, colonne: +bouton.dataset.c });
        toast(`Bouteille rangée en ${positionCase({ rangee: +bouton.dataset.r, colonne: +bouton.dataset.c })}`
          + (serieADeplacer.length ? ` · encore ${serieADeplacer.length}` : ""));
        boutonADeplacer = serieADeplacer.shift() || null;  // la suivante du carton, tout de suite
        location.hash = `#/caves/${c.id}`;
        route();
      } catch (err) { toast(err.message, true); finDeplacement(); }
    } else {
      await dialogueRanger(k, +bouton.dataset.r, +bouton.dataset.c);
    }
  }));

  /* --- un casier mis en avant : les autres s'estompent, ses rangs de derrière s'écartent (vue éclatée) */
  const conteneurPlan = $("#plan-conteneur", main);
  const selectionner = (id) => {
    if (!conteneurPlan) return;
    const actuel = conteneurPlan.dataset.casierChoisi || "";
    const choisi = id && String(id) !== actuel ? String(id) : "";
    conteneurPlan.dataset.casierChoisi = choisi;
    conteneurPlan.classList.toggle("avec-selection", !!choisi);
    $$(".casier-bloc", conteneurPlan).forEach((bloc) => {
      const lui = bloc.dataset.casierBloc === choisi;
      bloc.classList.toggle("selectionne", lui);
      bloc.classList.toggle("estompe", !!choisi && !lui);
      const plan = $(".plan", bloc);
      const eclate = lui && !!plan?.classList.contains("multi");
      if (plan && plan.classList.contains("eclate") !== eclate) {
        plan.classList.add("anime");
        plan.classList.toggle("eclate", eclate);
        setTimeout(() => plan.classList.remove("anime"), 600);
      }
    });
    $$("[data-selection]", conteneurPlan).forEach((b) => b.setAttribute("aria-pressed", b.dataset.selection === choisi));
    if (choisi) setTimeout(() => $(`[data-casier-bloc="${choisi}"]`, conteneurPlan)?.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" }), 520);
  };
  if (conteneurPlan) {
    $$("[data-selection]", conteneurPlan).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); selectionner(+b.dataset.selection); }));
    // toucher un casier estompé le met en avant (au lieu d'ouvrir une bouteille) ; toucher le fond revient à la vue d'ensemble
    conteneurPlan.addEventListener("click", (e) => {
      const estompe = e.target.closest(".casier-bloc.estompe");
      if (estompe) { e.preventDefault(); e.stopPropagation(); selectionner(+estompe.dataset.casierBloc); return; }
      // casier avec des rangs derrière : le premier toucher sur une bouteille l'ouvre en vue éclatée,
      // le suivant agit sur la bouteille (maintenant bien visible, même au fond)
      const fermee = e.target.closest(".case-cave") && e.target.closest(".plan.multi:not(.eclate)");
      if (fermee) { e.preventDefault(); e.stopPropagation(); selectionner(+fermee.dataset.k); return; }
      if (conteneurPlan.dataset.casierChoisi && (e.target === conteneurPlan || e.target.matches(".casiers, .colonne-casiers"))) selectionner(null);
    }, true);
    main.addEventListener("keydown", (e) => { if (e.key === "Escape" && conteneurPlan.dataset.casierChoisi) selectionner(null); });
  }
  // une bouteille à localiser au fond : son casier s'ouvre directement en vue éclatée
  const auFond = $(".case-cave.surligne:not([data-p='1'])", main);
  if (auFond) selectionner(+auFond.dataset.k);

  /* --- vue liste */
  const conteneur = $("#plan-conteneur", main);
  const vueListe = $("#vue-liste", main);
  const changerVue = (vue) => {
    if (!conteneur) return;
    conteneur.hidden = vue !== "plan";
    vueListe.hidden = vue !== "liste";
    $$("[data-vue]", main).forEach((b) => { const on = b.dataset.vue === vue; b.classList.toggle("actif", on); b.setAttribute("aria-pressed", on); });
    $$("[data-zoom]", main).forEach((b) => (b.disabled = vue !== "plan"));
    memoire.ecrire("tessvine-plan-vue", vue === "liste" ? "liste" : null);
    if (vue === "plan") majZoom();
  };
  $$("[data-vue]", main).forEach((b) => (b.onclick = () => changerVue(b.dataset.vue)));
  if (vueListe) {
    const ouvrirLigne = (e) => {
      const li = e.target.closest("li[data-b]");
      if (!li || (e.type === "keydown" && e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      ouvrirBouteille(parId.get(+li.dataset.b));
    };
    vueListe.addEventListener("click", ouvrirLigne);
    vueListe.addEventListener("keydown", ouvrirLigne);
  }

  /* --- zoom : boutons, pincement à deux doigts, Ctrl + molette ; la taille choisie est mémorisée */
  let taille = 58;
  const appliquerZoom = (v) => {
    taille = Math.round(Math.max(ZOOMS[0] - 4, Math.min(ZOOMS[ZOOMS.length - 1] + 8, v)));
    conteneur.style.setProperty("--case", taille + "px");
    const moins = $("[data-zoom='-1']", main), plus = $("[data-zoom='1']", main);
    if (moins) moins.disabled = taille <= ZOOMS[0] - 4;
    if (plus) plus.disabled = taille >= ZOOMS[ZOOMS.length - 1] + 8;
  };
  const tailleAjustee = () => {
    // la largeur du plan varie linéairement avec la taille d'une case : deux mesures suffisent
    const bloc = $(".casiers", conteneur);
    conteneur.style.setProperty("--case", "40px");
    const l40 = bloc.scrollWidth;
    conteneur.style.setProperty("--case", "80px");
    const l80 = bloc.scrollWidth;
    const pente = (l80 - l40) / 40;
    const style = getComputedStyle(conteneur);
    const dispo = conteneur.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 2;
    return pente > 0 ? (dispo - (l40 - 40 * pente)) / pente : 58;
  };
  const majZoom = () => {
    if (!conteneur || conteneur.hidden) return;
    const memo = +memoire.lire("tessvine-plan-case");
    appliquerZoom(memo || Math.max(36, Math.min(66, tailleAjustee())));
  };
  if (conteneur) {
    majZoom();
    $$("[data-zoom]", main).forEach((b) => (b.onclick = () => {
      if (b.dataset.zoom === "ajuster") {
        memoire.ecrire("tessvine-plan-case", null);  // retour au réglage automatique
        appliquerZoom(Math.max(ZOOMS[0] - 4, Math.min(76, tailleAjustee())));
        return;
      }
      const sens = +b.dataset.zoom;
      const suivant = sens > 0 ? ZOOMS.find((z) => z > taille + 1) : [...ZOOMS].reverse().find((z) => z < taille - 1);
      appliquerZoom(suivant ?? (sens > 0 ? ZOOMS[ZOOMS.length - 1] + 8 : ZOOMS[0] - 4));
      memoire.ecrire("tessvine-plan-case", taille);
    }));
    conteneur.addEventListener("wheel", (e) => {
      if (!e.ctrlKey) return;  // pincement du pavé tactile, ou Ctrl + molette
      e.preventDefault();
      appliquerZoom(taille * (e.deltaY < 0 ? 1.06 : 1 / 1.06));
      memoire.ecrire("tessvine-plan-case", taille);
    }, { passive: false });
    const doigts = new Map();
    let pince = null;
    const ecart = () => { const [a, b] = [...doigts.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; };
    conteneur.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "touch") return;
      doigts.set(e.pointerId, [e.clientX, e.clientY]);
      if (doigts.size === 2) pince = { ecart: ecart(), taille };
    });
    conteneur.addEventListener("pointermove", (e) => {
      if (!doigts.has(e.pointerId)) return;
      doigts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pince && doigts.size === 2) appliquerZoom(pince.taille * ecart() / pince.ecart);
    });
    const leve = (e) => {
      doigts.delete(e.pointerId);
      if (pince && doigts.size < 2) { pince = null; memoire.ecrire("tessvine-plan-case", taille); }
    };
    conteneur.addEventListener("pointerup", leve);
    conteneur.addEventListener("pointercancel", leve);

    /* --- infobulle au survol de la souris */
    const bulle = document.createElement("div");
    bulle.className = "infobulle";
    bulle.setAttribute("aria-hidden", "true");
    main.append(bulle);
    const placer = (e) => {
      const l = bulle.offsetWidth, h = bulle.offsetHeight;
      const x = Math.min(window.innerWidth - l - 10, e.clientX + 16);
      const y = e.clientY + 18 + h > window.innerHeight ? e.clientY - h - 14 : e.clientY + 18;
      bulle.style.left = x + "px";
      bulle.style.top = y + "px";
    };
    const avecSouris = matchMedia("(hover: hover) and (pointer: fine)").matches;
    conteneur.addEventListener("pointerdown", () => bulle.classList.remove("visible"));
    window.addEventListener("scroll", () => bulle.classList.remove("visible"), { passive: true });
    conteneur.addEventListener("pointerover", (e) => {
      if (e.pointerType !== "mouse" || !avecSouris) return;
      const bouton = e.target.closest(".case-cave.pleine");
      if (!bouton) return;
      const b = parId.get(+bouton.dataset.b);
      bulle.innerHTML = `<span class="nom">${titreVin(b)}</span>${esc([b.appellation || b.region, b.domaine].filter(Boolean).join(" · "))}
        <span class="lieu">${esc(nomCasier(casierDe(b)))} · ${positionCase(b)}</span>${badgeStatut(b.statut)}`;
      bulle.classList.add("visible");
      placer(e);
    });
    conteneur.addEventListener("pointermove", (e) => { if (bulle.classList.contains("visible")) placer(e); });
    conteneur.addEventListener("pointerout", (e) => {
      if (e.target.closest(".case-cave.pleine") && !e.relatedTarget?.closest?.(".case-cave.pleine")) bulle.classList.remove("visible");
    });
    conteneur.addEventListener("scroll", () => bulle.classList.remove("visible"), { passive: true });
  }

  /* --- mettre en évidence : par couleur, par garde, ou par recherche ; le reste s'estompe */
  let filtre = null;
  let recherche = "";
  const groupe = (cle) => GROUPES_GARDE.find((g) => g.cle === cle);
  const correspond = (b) => {
    if (filtre && (filtre.type === "couleur" ? b.couleur !== filtre.cle : !groupe(filtre.cle).statuts.includes(b.statut))) return false;
    if (!recherche) return true;
    const texte = sansAccent([b.nom, b.domaine, b.appellation, b.region, b.cepages, b.millesime, positionCase(b), nomCasier(casierDe(b))].join(" "));
    return recherche.split(/\s+/).every((mot) => texte.includes(mot));
  };
  const surligner = () => {
    const actif = !!(filtre || recherche);
    let n = 0, premier = null;
    $$(".case-cave.pleine", main).forEach((bouton) => {
      const ok = correspond(parId.get(+bouton.dataset.b));
      bouton.classList.toggle("estompee", actif && !ok);
      bouton.classList.toggle("trouvee", actif && ok);
      if (actif && ok) { n++; premier = premier || bouton; }
    });
    $$("#vue-liste li[data-b]", main).forEach((li) => li.classList.toggle("estompee", actif && !correspond(parId.get(+li.dataset.b))));
    const res = $("#resultat-surlignage", main);
    if (res) res.textContent = actif ? (n ? `${pluriel(n, "bouteille")} en évidence` : "Aucune bouteille ne correspond") : "";
    return premier;
  };
  $$(".plan-puces .puce", main).forEach((p) => (p.onclick = () => {
    const meme = filtre && filtre.type === p.dataset.type && filtre.cle === p.dataset.cle;
    filtre = meme ? null : { type: p.dataset.type, cle: p.dataset.cle };
    $$(".plan-puces .puce", main).forEach((x) => { const on = x === p && !meme; x.classList.toggle("actif", on); x.setAttribute("aria-pressed", on); });
    surligner();
  }));
  const champ = $("#plan-recherche", main);
  if (champ) {
    let minuteur;
    champ.addEventListener("input", () => {
      clearTimeout(minuteur);
      minuteur = setTimeout(() => {
        recherche = sansAccent(champ.value.trim());
        const premier = surligner();
        if (premier && recherche && conteneur && !conteneur.hidden) premier.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
      }, 150);
    });
  }

  if (new URLSearchParams(params).get("ranger") && aRanger.length) voirARanger();
  const idPlacer = +new URLSearchParams(params).get("placer");
  const aPlacer = aRanger.find((b) => b.id === idPlacer) || toutesBouteilles.find((b) => b.id === idPlacer);
  if (aPlacer) commencerRangement(aPlacer);
  else if (boutonADeplacer) commencerRangement(boutonADeplacer, false);  // déplacement commencé dans une autre cave
  if (surligne) ($(".case-cave.surligne", main) || $(".liste li.surligne", main))?.scrollIntoView({ block: "center", inline: "center", behavior: "smooth" });
  const zoneClimat = $("#climat-cave", main);
  const planActif = () => location.hash === hashPlan && zoneClimat.isConnected;
  let requeteClimat = 0;
  const actualiserClimat = async () => {
    if (!planActif()) return;
    const requete = ++requeteClimat;
    const message = (texte) => `<p class="muted petit-texte">${esc(I18N.t(texte))}</p>`;
    zoneClimat.innerHTML = message("Chargement…");
    const climat = await api("GET", `caves/${c.id}/climat`).catch(() => null);
    if (!planActif() || requete !== requeteClimat) return;
    const affectes = c.capteur_temperature || c.capteur_humidite;
    // Le serveur ne reprend les capteurs globaux que pour une cave unique sans affectation.
    const mesures = affectes || caves.length === 1 ? climatBandeau(climat) : "";
    zoneClimat.innerHTML = mesures ? (affectes ? "" : message("Climat par défaut")) + mesures
      : message(affectes || !climat ? "Mesures de cette cave indisponibles." : "Aucun capteur configuré pour cette cave.");
  };
  const boutonCapteurs = $("#regler-capteurs", main);
  boutonCapteurs.onclick = async () => {
    boutonCapteurs.disabled = true;
    const capteurs = await api("GET", "ha/capteurs").catch(() => []);
    boutonCapteurs.disabled = false;
    if (!planActif() || $("#dialogue").open) return;
    dialogue(`<span class="surtitre">Configurer les capteurs</span><h2 translate="no">${esc(c.nom)}</h2>
      <p class="muted">Les deux capteurs sont facultatifs. Les étagères utilisent les capteurs de cette cave.</p>
      ${!capteurs.some((s) => s.type === "temperature") || !capteurs.some((s) => s.type === "humidity")
        ? `<p class="muted">Si la liste est vide, saisissez un identifiant Home Assistant ou laissez le champ vide.</p>` : ""}
      <div class="form">
        <label class="large">Capteur de température ${choixCapteur(capteurs, "capteur_temperature", "temperature", c.capteur_temperature)}</label>
        <label class="large">Capteur d'humidité ${choixCapteur(capteurs, "capteur_humidite", "humidity", c.capteur_humidite)}</label>
      </div><div class="actions"><button class="bouton" type="button" data-fermer>Annuler</button><button class="bouton primaire" type="submit">Enregistrer</button></div>`,
    { onSubmit: async (data) => {
      const corps = { capteur_temperature: data.capteur_temperature.trim(), capteur_humidite: data.capteur_humidite.trim() };
      const capteursEnregistres = await api("PUT", `caves/${c.id}/capteurs`, corps);
      c.capteur_temperature = capteursEnregistres?.capteur_temperature ?? corps.capteur_temperature;
      c.capteur_humidite = capteursEnregistres?.capteur_humidite ?? corps.capteur_humidite;
      toast("Capteurs enregistrés");
      await actualiserClimat();
    } });
  };
  await actualiserClimat();
}

/** Ajouter (ou modifier) une étagère : en haut, en bas, à gauche ou à droite d'un casier de la cave. */
function dialogueEtagere(cave, etagere) {
  // « Personnalisez votre rangée » : une étagère (ou une colonne à côté), sa disposition et ses rangs derrière,
  // et le nombre de rangées identiques à ajouter d'un coup, empilées les unes sous les autres.
  const casiers = [{ id: cave.id, nom: "Casier principal" }, ...cave.etageres.filter((e) => e.id !== etagere?.id).map((e) => ({ id: e.id, nom: nomCasier(e) }))];
  const positions = { bas: "En dessous (nouvelle rangée)", haut: "Au-dessus (nouvelle rangée)", droite: "À droite (nouvelle colonne)", gauche: "À gauche (nouvelle colonne)" };
  const derniere = cave.etageres.length ? cave.etageres[cave.etageres.length - 1].id : cave.id;
  let nombre = 1;
  dialogue(`<span class="surtitre">Plan de cave</span><h2>${etagere ? esc(nomCasier(etagere)) : "Personnalisez votre rangée"}</h2>
    <div class="form">
      <label>Position<select name="position">${options(positions, etagere?.position || "bas")}</select></label>
      <label>Par rapport à<select name="ref_id">${casiers.map((k) => `<option value="${k.id}"${k.id === (etagere?.ref_id || derniere) ? " selected" : ""}>${esc(k.nom)}</option>`).join("")}</select></label>
      <div class="large"><h3 style="margin:6px 0 10px">Disposition des bouteilles</h3><div id="config-disposition"></div></div>
      <label class="large">Nom (facultatif)<input name="nom" value="${esc(etagere?.nom || "")}" placeholder="Sans nom : rien n'est affiché au-dessus de l'étagère"></label>
      <label class="large">Est-ce une cave électrique (réfrigérée) ?<select name="refrigere" required>
        <option value=""${etagere?.refrigere === undefined && !cave.refrigere ? " selected" : ""} disabled>Choisir…</option>
        <option value="1"${etagere?.refrigere || (!etagere && cave.refrigere) ? " selected" : ""}>Oui : je serai prévenu des places libres</option>
        <option value="0"${etagere?.refrigere === 0 ? " selected" : ""}>Non : étagère ou casier non refroidi</option></select></label>
      ${champCouleurs(etagere ? etagere.couleurs : cave.couleurs)}
      ${etagere ? "" : `<div class="large reglage-ligne nombre-rangees"><div class="libelle"><b>Rangées identiques</b><span>ajoutées les unes sous les autres</span></div>
        <div class="pas-a-pas" role="group" aria-label="Rangées identiques"><button type="button" data-nb="-1" aria-label="Moins" disabled>−</button><output id="nb-rangees">1</output><button type="button" data-nb="1" aria-label="Plus">+</button></div></div>`}
    </div>
    <div class="actions">${etagere ? `<button class="bouton danger" type="button" id="suppr-etagere">Supprimer</button>` : ""}
      <button class="bouton" data-fermer>Annuler</button><button class="bouton primaire" type="submit">${etagere ? "Enregistrer" : "Enregistrer la rangée"}</button></div>`,
  {
    large: true,
    onSubmit: async (data, form) => {
      data.disposition = config.valeur();
      data.couleurs = couleursCochees(form);
      if (etagere) {
        await api("PUT", `caves/${etagere.id}`, { ...data, description: etagere.description });
        toast("Étagère modifiée");
      } else {
        // la 1re à la position choisie, les suivantes juste en dessous de la précédente
        let ref = data.ref_id;
        for (let i = 0; i < nombre; i++) {
          const nom = data.nom && nombre > 1 ? `${data.nom} ${i + 1}` : data.nom;
          const r = await api("POST", "caves", { ...data, nom, parent_id: cave.id, ref_id: ref, position: i ? "bas" : data.position });
          ref = r.id;
        }
        toast(nombre > 1 ? `${nombre} rangées ajoutées` : "Rangée ajoutée");
      }
      route();
    },
  });
  $$("#dialogue [data-nb]").forEach((b) => b.addEventListener("click", () => {
    nombre = Math.max(1, Math.min(20, nombre + +b.dataset.nb));
    $("#nb-rangees").textContent = nombre;
    $('#dialogue [data-nb="-1"]').disabled = nombre <= 1;
    $('#dialogue [data-nb="1"]').disabled = nombre >= 20;
  }));
  const config = configurateurDisposition($("#config-disposition"),
    etagere ? profondeursDe(etagere) : [{ largeur: Math.min(profondeursDe(cave)[0]?.largeur || 6, 12), hauteur: 1, empilement: "aligne" }]);
  const suppr = $("#suppr-etagere");
  if (suppr) suppr.onclick = async () => {
    $("#dialogue").close();
    if (await confirmer(`Supprimer « ${nomCasier(etagere)} » ? Ses ${etagere.bouteilles.length} bouteille(s) resteront dans la cave, sans emplacement précis.`, "Supprimer")) {
      await api("DELETE", `caves/${etagere.id}`);
      toast("Étagère supprimée");
      route();
    }
  };
}

async function dialogueRanger(cave, rangee, colonne) {
  // une place vide touchée : on choisit le vin parmi ses fiches (bouteille, nom, millésime, appellation), avec une recherche
  const [nonRangees, vins] = await Promise.all([api("GET", "bouteilles/non-rangees"), api("GET", "vins?stock=all&tri=nom")]);
  const groupes = {};
  nonRangees.forEach((b) => { groupes[b.vin_id] = groupes[b.vin_id] || { ...b, n: 0 }; groupes[b.vin_id].n++; });
  // les vins prévus pour ce casier d'abord (#26) ; les autres restent possibles, signalés
  const prevu = (v) => couleurPrevue(cave, v.couleur);
  const ailleurs = Object.values(groupes).sort((x, y) => prevu(y) - prevu(x));
  // seulement des bouteilles réellement en stock : celles sans place, puis celles déjà rangées ailleurs (on les déplace)
  const fiches = vins.filter((v) => v.stock > 0 && !groupes[v.id])
    .sort((x, y) => prevu(y) - prevu(x) || sansAccent(x.nom).localeCompare(sansAccent(y.nom)) || (x.millesime || 0) - (y.millesime || 0));
  const cherche = (v) => sansAccent([v.nom, v.millesime, v.domaine, v.appellation, v.region, v.cepages].filter(Boolean).join(" "));
  const carte = (v, attr, etiquette) => `<button type="button" class="fiche-choix" ${attr} data-cherche="${esc(cherche(v))}" aria-pressed="false">
      <span class="mini-bouteille">${vignetteVin(v, "silhouette", v.nom)}</span>
      <span class="grandit"><span class="titre">${titreVin(v)}</span>
        <span class="muted petit-texte tronque">${esc([v.appellation || v.region, v.domaine].filter(Boolean).join(" · ")) || "&nbsp;"}</span>
        ${prevu(v) ? "" : `<span class="petit-texte hors-couleur" title="${esc(texteCouleurs(cave))}">⚠ Pas prévu pour ce casier</span>`}</span>
      <span class="etiquette-choix">${etiquette}</span></button>`;
  const d = dialogue(`<span class="surtitre">${esc(nomCasier(cave))}</span><h2>Emplacement ${positionCase({ rangee, colonne })}</h2>
    <input type="hidden" name="bouteille_id">
    <label class="recherche recherche-fiches">${ic("recherche")}<input type="search" id="fiches-recherche" placeholder="Rechercher : nom, millésime, domaine…" aria-label="Rechercher un vin" autocomplete="off"></label>
    <div class="fiches-liste" id="fiches-liste">
      ${ailleurs.length ? `<h3>À ranger <span class="muted petit-texte">bouteilles déjà en stock, sans place</span></h3>
        <div class="fiches-grille">${ailleurs.map((b) => carte(b, `data-bouteille="${b.id}" data-nom="${titreVin(b)}"`,
          `×${b.n}<small>${b.cave_nom ? `en vrac · ${esc(b.cave_nom)}` : "non rangée"}</small>`)).join("")}</div>` : ""}
      ${fiches.length ? `<h3>Déplacer une bouteille déjà rangée <span class="muted petit-texte">elle quitte sa place actuelle</span></h3>
      <div class="fiches-grille">${fiches.map((v) => carte(v, `data-vin="${v.id}" data-nom="${titreVin(v)}"`,
        `${v.stock}<small>en cave</small>`)).join("")}</div>` : ""}
      ${!ailleurs.length && !fiches.length ? `<p class="muted">Aucune bouteille en stock. Ajoutez d'abord un vin à votre cave.</p>` : ""}
      <p class="muted petit-texte" id="fiches-vide" hidden>Aucun vin ne correspond.</p>
    </div>
    <div class="carte nouveau-vin-case">
      <b>Vin absent de la liste ?</b>
      <p class="muted petit-texte" style="margin:4px 0 8px">Scannez son code-barres ou photographiez la bouteille : il sera ajouté à la cave et rangé dans cette case.</p>
      <button type="button" class="bouton" id="case-nouveau">${ic("plus")} Nouveau vin dans cette case</button>
    </div>
    <div class="actions"><button class="bouton" data-fermer>Annuler</button><button class="bouton primaire" type="submit" id="ranger-ici" disabled>Ranger ici</button></div>`,
  {
    large: true,
    onSubmit: async (data) => {
      if (!data.bouteille_id) throw new Error("Choisissez une bouteille");
      await api("PUT", `bouteilles/${data.bouteille_id}`, { cave_id: cave.id, rangee, colonne });
      toast("Bouteille rangée");
      route();
    },
  });
  // toucher une fiche la choisit ; le bouton rappelle ce qui sera rangé
  const bouton = $("#ranger-ici", d);
  $("#fiches-liste", d).addEventListener("click", async (e) => {
    const f = e.target.closest(".fiche-choix");
    if (!f) return;
    $$(".fiche-choix", d).forEach((x) => x.setAttribute("aria-pressed", x === f));
    $("[name=bouteille_id]", d).value = "";
    bouton.disabled = true;
    if (f.dataset.bouteille) {
      $("[name=bouteille_id]", d).value = f.dataset.bouteille;
      bouton.textContent = `Ranger ici : ${f.dataset.nom}`;
    } else {
      // vin déjà rangé ailleurs : on déplace une de ses bouteilles (celle d'une autre cave en priorité)
      const v = await api("GET", `vins/${f.dataset.vin}`);
      // sinon une bouteille d'une cave en vrac (rangée, mais sans case)
      const b = v.bouteilles.find((x) => x.cave_id !== cave.id && x.rangee) || v.bouteilles.find((x) => x.rangee) || v.bouteilles.find((x) => x.cave_id);
      if (!b || f.getAttribute("aria-pressed") !== "true") return;
      $("[name=bouteille_id]", d).value = b.id;
      bouton.textContent = `Déplacer ici : ${f.dataset.nom} (depuis ${b.rangee ? positionCase(b) : "rangement libre"}${b.cave_nom ? ` · ${b.cave_nom}` : ""})`;
    }
    bouton.disabled = false;
  });
  $("#fiches-liste", d).addEventListener("dblclick", (e) => { if (e.target.closest(".fiche-choix")) bouton.click(); });
  $("#fiches-recherche", d).addEventListener("input", (e) => {
    const q = sansAccent(e.target.value.trim());
    let visibles = 0;
    $$(".fiche-choix", d).forEach((f) => { const ok = !q || q.split(/\s+/).every((m) => f.dataset.cherche.includes(m)); f.hidden = !ok; visibles += ok; });
    $$(".fiches-liste h3", d).forEach((h) => { h.hidden = !$$(".fiche-choix:not([hidden])", h.nextElementSibling).length; });
    $("#fiches-vide", d).hidden = visibles > 0;
  });
  $("#case-nouveau", d).onclick = () => {
    rangement = { cave_id: cave.id, cave_nom: nomCasier(cave), rangee, colonne };
    d.close();
    location.hash = "#/ajouter";
  };
}

function dialogueCave(c) {
  // création : nom, type de cave et disposition complète (largeur, hauteur, empilement, rangs derrière) ;
  // modification : nom et description seulement, la disposition se règle avec le crayon du casier.
  dialogue(`<span class="surtitre">Plan de cave</span><h2>${c ? "Modifier la cave" : "Nouvelle cave"}</h2>
    <div class="form">
      <label class="large">Nom<input name="nom" required value="${esc(c?.nom)}" placeholder="Cave du sous-sol, armoire à vin…"></label>
      <label class="large">Description<input name="description" value="${esc(c?.description)}" placeholder="Température, emplacement…"></label>
      ${c ? `<p class="large muted petit-texte" style="margin:0">${c.capacite ? "Pour changer la disposition des bouteilles, touchez le crayon au-dessus du casier." : "Cave sans plan : les bouteilles y sont rangées en vrac."}</p>` : `
      <label class="large">Est-ce une cave électrique (réfrigérée) ?<select name="refrigere" required>
        <option value="" selected disabled>Choisir…</option>
        <option value="1">Oui : je serai prévenu des places libres</option>
        <option value="0">Non : étagère ou casier non refroidi</option></select></label>
      ${champCouleurs("")}
      <label class="large">Plan<select name="avec_plan">
        <option value="1" selected>Casier avec un plan : chaque bouteille a sa place</option>
        <option value="0">Rangement libre, sans plan (carton, étagère en vrac…)</option></select></label>
      <div class="large" id="bloc-disposition"><h3 style="margin:6px 0 10px">Disposition des bouteilles</h3><div id="config-disposition"></div></div>`}
    </div>
    <div class="actions"><button class="bouton" data-fermer>Annuler</button><button class="bouton primaire" type="submit">Enregistrer</button></div>`,
  {
    large: !c,
    onSubmit: async (data, form) => {
      const corps = c ? { nom: data.nom, description: data.description }
        : { nom: data.nom, description: data.description, refrigere: data.refrigere, couleurs: couleursCochees(form),
            ...(data.avec_plan === "1" ? { disposition: config.valeur() } : { rangees: 0, colonnes: 0 }) };
      const r = c ? await api("PUT", `caves/${c.id}`, corps) : await api("POST", "caves", corps);
      toast("Cave enregistrée");
      if (location.hash === `#/caves/${r.id}`) route(); else location.hash = `#/caves/${r.id}`;
    },
  });
  let config = null;
  if (!c) {
    config = configurateurDisposition($("#config-disposition"), [{ largeur: 6, hauteur: 8, empilement: "aligne" }]);
    $("#dialogue [name=avec_plan]").onchange = (e) => { $("#bloc-disposition").hidden = e.target.value !== "1"; };
  }
}

const PLATS_CHAUDS = ["boeuf", "agneau", "canard", "gibier", "volaille", "porc", "poisson", "pates_pizza", "epice"];
const niveauAccord = (n) => n >= 75 ? "Accord parfait" : n >= 55 ? "Très bon accord" : n >= 35 ? "Bon accord" : "Accord possible";

async function pageCeSoir(main) {
  let plat = "", couleur = "";
  const icones = REF.plats_icones || {};
  main.innerHTML = `${enTete("Accords", "Mets &amp; Vins")}
    <p class="muted">Que mangez-vous ? La cave classe ses bouteilles de la mieux accordée à la moins accordée, et à accord égal, celles à boire en priorité.</p>
    <div class="plats-tuiles" id="plats" role="group" aria-label="Plat">
      ${Object.entries(REF.plats).map(([k, l]) => `<button type="button" class="tuile-plat${PLATS_CHAUDS.includes(k) ? " chaud" : ""}" data-plat="${k}" aria-pressed="false">
        <span class="fumee" aria-hidden="true"><i></i><i></i><i></i></span>
        <span class="emoji" aria-hidden="true">${icones[k] || "🍽️"}</span><span class="nom">${esc(l)}</span></button>`).join("")}
    </div>
    <div class="filtres filtre-couleur" style="max-width:280px"><select id="couleur" aria-label="Couleur">${options(REF.couleurs, "", "Toutes couleurs")}</select></div>
    <div id="suggestions" class="suggestions-liste"></div>`;
  const charger = async () => {
    const res = await api("GET", "suggestion?" + new URLSearchParams({ plat, couleur, limite: 10 }));
    $("#suggestions", main).innerHTML = res.length ? res.map((s, i) => `
      <div class="carte suggestion-vin${i === 0 && plat ? " meilleure" : ""}">
        <a class="photo-vin" href="#/vins/${s.vin.id}" aria-hidden="true" tabindex="-1">${vignetteVin(s.vin, "mini")}</a>
        <div class="grandit">
          ${s.accord != null ? `<div class="accord"><span class="jauge"><span style="width:${s.accord}%"></span></span>${niveauAccord(s.accord)}</div>` : ""}
          <a class="titre" href="#/vins/${s.vin.id}">${titreVin(s.vin)}</a>
          <div class="muted petit-texte">${sousTitre(s.vin)}</div>
          <div class="petit-texte raisons">${s.raisons.map(esc).join(" · ")}</div>
        </div>
        <div class="cote"><span class="qte">×${s.vin.stock}</span><button class="bouton petit primaire" data-i="${i}">${ic("soir")} Déguster / sortir</button></div>
      </div>`).join("")
      : `<div class="carte vide"><span class="surtitre">Aucun accord</span>Aucune bouteille prête à boire ne s'accorde avec ce plat. Essayez une autre couleur ou un autre plat.</div>`;
    $$("[data-i]", main).forEach((b) => (b.onclick = () => dialogueSortie(res[+b.dataset.i].vin, null, charger)));
  };
  $("#plats", main).addEventListener("click", (e) => {
    const b = e.target.closest("[data-plat]");
    if (!b) return;
    plat = b.classList.contains("actif") ? "" : b.dataset.plat;  // retoucher le plat le désélectionne
    $$("#plats .tuile-plat", main).forEach((x) => { const on = x.dataset.plat === plat; x.classList.toggle("actif", on); x.setAttribute("aria-pressed", on); });
    charger().then(() => { if (plat && window.innerWidth < 761) $("#suggestions", main).scrollIntoView({ behavior: "smooth", block: "start" }); });
  });
  $("#couleur", main).onchange = (e) => { couleur = e.target.value; charger(); };
  await charger();
}

const urlEnvie = (e, verso, jeton = e.created_at) => avecCle(`api/envies/${e.id}/photo?${verso ? "face=verso&" : ""}t=${encodeURIComponent(jeton)}`);

async function preparerEnvieParCodeBarres() {
  const code = await scanner();
  if (!code) return null;
  const resultat = await api("GET", `scan/${encodeURIComponent(code)}`);
  const v = resultat.local || resultat.externe?.vin || {};
  return { code, nom: v.nom || "", type_boisson: Object.hasOwn(TYPES_BOISSON, v.type_boisson) ? v.type_boisson : "",
    details: [v.domaine, v.millesime, v.format, code].filter(Boolean).join(" · ") };
}

async function pageEnvies(main) {
  const [envies, capacites] = await Promise.all([api("GET", "envies"), CAPACITES ? null : api("GET", "capacites").catch(() => null)]);
  if (capacites) CAPACITES = capacites;
  main.innerHTML = `${enTete("À acheter, à goûter", "Envies", `<a class="bouton discret" href="#/envies" id="envie-sans-photo">Sans photo</a>
      <label class="bouton primaire">${ic("plus")} Ajouter<input type="file" accept="image/*" capture="environment" hidden id="envie-recto"></label>`)}
    <div class="carte envies">
      <form class="filtres" id="ajout" style="margin-bottom:8px">
        <input name="nom" placeholder="Boisson à acheter ou à goûter…" required style="flex:2 1 200px" aria-label="Nom">
        <input name="details" placeholder="Détails (millésime, caviste, prix…)" style="flex:3 1 200px" aria-label="Détails">
        <select name="type_boisson" aria-label="Type de boisson">${options(TYPES_BOISSON, "", "Type à confirmer")}</select>
        <button class="bouton" type="button" id="envie-scan">${ic("code-barres")} Scanner pour les envies</button>
        <button class="bouton primaire" type="submit">Ajouter</button></form>
      <p class="muted petit-texte" id="envie-scan-etat" role="status" hidden></p>
      ${envies.length ? `<ul class="liste">${envies.map((e) => `<li>
        <input type="checkbox" data-id="${e.id}" ${e.fait ? "checked" : ""} aria-label="Fait">
        <a class="ligne-envie" href="#/envies/${e.id}">
          ${e.a_photo || e.a_photo_verso ? `<img class="vignette-envie" src="${urlEnvie(e, !e.a_photo)}" alt="" loading="lazy">` : ""}
          <span class="grandit${e.fait ? " fait" : ""}"><span class="titre">${esc(e.nom)}</span>
          ${Object.hasOwn(TYPES_BOISSON, e.type_boisson) ? `<span class="statut">${esc(TYPES_BOISSON[e.type_boisson])}</span>` : ""}
          ${e.details ? `<span class="muted petit-texte">${esc(e.details)}</span>` : ""}</span>
          <span class="chevron" aria-hidden="true">›</span></a>
        <button class="bouton petit discret" data-suppr="${e.id}" aria-label="Supprimer">${ic("fermer")}</button></li>`).join("")}</ul>`
        : `<p class="muted">Votre liste est vide. Touchez « Ajouter » et photographiez l'étiquette d'un vin qui vous a plu. La liste est aussi disponible dans Home Assistant (liste de tâches « Tessvine – Envies »).</p>`}
    </div>`;
  const recto = $("#envie-recto", main);
  recto.onchange = () => { const f = recto.files[0]; recto.value = ""; if (f) ajouterEnvie(f); };
  recto.addEventListener("cancel", () => ajouterEnvie(null));  // appareil photo refermé : on continue sans l'étiquette
  $("#envie-sans-photo", main).onclick = (e) => { e.preventDefault(); formulaireEnvie({}); };
  const formulaire = $("#ajout", main);
  const bouton = $("#envie-scan", main);
  const etat = $("#envie-scan-etat", main);
  let dernierCode;
  bouton.onclick = async () => {
    if (bouton.disabled) return;
    bouton.disabled = true;
    etat.hidden = true;
    try {
      const brouillon = await preparerEnvieParCodeBarres();
      if (!brouillon || !formulaire.isConnected) return;
      const nom = formulaire.elements.namedItem("nom");
      const details = formulaire.elements.namedItem("details");
      const type = formulaire.elements.namedItem("type_boisson");
      const remplacer = dernierCode != null && dernierCode !== brouillon.code;
      if (remplacer || !nom.value.trim()) nom.value = brouillon.nom;
      if (remplacer || !type.value) type.value = brouillon.type_boisson;
      if (remplacer || !details.value.trim()) details.value = brouillon.details;
      else if (!details.value.includes(brouillon.code)) details.value += ` · ${brouillon.code}`;
      dernierCode = brouillon.code;
      etat.textContent = I18N.t(brouillon.nom
        ? "Vérifiez les champs, puis appuyez sur Ajouter."
        : "Code-barres non reconnu. Saisissez le nom, puis appuyez sur Ajouter.");
      etat.hidden = false;
      if (!nom.value.trim()) nom.focus();
    } catch {
      etat.textContent = I18N.t("Recherche indisponible. Vous pouvez ajouter cette envie manuellement.");
      etat.hidden = false;
    } finally {
      bouton.disabled = false;
    }
  };
  formulaire.onsubmit = async (e) => {
    e.preventDefault();
    await api("POST", "envies", Object.fromEntries(new FormData(e.target)));
    route();
  };
  $$("[data-id]", main).forEach((c) => (c.onchange = async () => { await api("PUT", `envies/${c.dataset.id}`, { fait: c.checked }); route(); }));
  $$("[data-suppr]", main).forEach((b) => (b.onclick = async () => { await api("DELETE", `envies/${b.dataset.suppr}`); route(); }));
}

/** Demande une photo dans une petite fenêtre ; renvoie le fichier, null si « Ignorer », undefined si on ferme. */
function demanderPhoto(titre, texte) {
  return new Promise((resolve) => {
    let reponse;
    const d = dialogue(`<span class="surtitre">Nouvelle envie</span><h2>${titre}</h2><p class="muted">${texte}</p>
      <div class="actions"><button type="button" class="bouton" id="photo-ignorer">Ignorer</button>
        <label class="bouton primaire">${ic("camera")} Photographier<input type="file" accept="image/*" capture="environment" hidden id="photo-envie"></label></div>`);
    $("#photo-envie", d).onchange = (e) => { reponse = e.target.files[0] || null; d.close(); };
    $("#photo-ignorer", d).onclick = () => { reponse = null; d.close(); };
    d.addEventListener("close", () => resolve(reponse), { once: true });
  });
}

/** Ajout d'une envie : étiquette (déjà prise ou ignorée), verso (ou ignoré), lecture par l'IA, puis la fiche à vérifier. */
async function ajouterEnvie(fichierRecto) {
  const verso = await demanderPhoto("Et le verso ?", "La contre-étiquette aide l'IA (cépages, degré…). Vous pouvez l'ignorer.");
  if (verso === undefined) return;  // fenêtre fermée : on abandonne
  if (!fichierRecto && !verso) return formulaireEnvie({});
  const d = dialogue(`<span class="surtitre">Nouvelle envie</span><h2>Un instant…</h2><p class="muted" id="envie-etape">Envoi des photos…</p>`);
  try {
    const photos = {};
    const imageRecto = fichierRecto ? await redimensionner(fichierRecto, 1600) : null;
    const imageVerso = verso ? await redimensionner(verso, 1600) : null;
    if (imageRecto) photos.brouillon = (await api("POST", "brouillons", { image: imageRecto })).id;
    else if (imageVerso) photos.brouillon = (await api("POST", "brouillons", { image: imageVerso })).id;  // seul le verso : il tient lieu d'étiquette pour la lecture
    if (imageVerso && imageRecto) photos.verso = imageVerso;
    let champs = {};
    if ((CAPACITES?.ia?.possible) && photos.brouillon) {
      $("#envie-etape", d).textContent = "Lecture de l'étiquette par l'IA…";
      try { champs = (await api("POST", `brouillons/${photos.brouillon}/lire`, photos.verso ? { verso: photos.verso } : {})).champs || {}; }
      catch (err) { toast("Lecture impossible : " + err.message, true); }
    }
    if (!imageRecto && imageVerso) { photos.verso = imageVerso; delete photos.brouillon; }  // le verso reste un verso
    d.close();
    formulaireEnvie({ champs, photos, apercu: imageRecto || imageVerso });
  } catch (err) {
    d.close();
    toast(err.message, true);
  }
}

const CHAMPS_FICHE_ENVIE = [["domaine", "Domaine"], ["appellation", "Appellation"], ["region", "Région"], ["millesime", "Millésime"],
  ["cepages", "Cépages"], ["valeur", "Prix estimé"]];

/** Fiche d'une envie à vérifier (création) ou à modifier (envie existante). */
function formulaireEnvie({ envie, champs = {}, photos = {}, apercu }) {
  const f = { ...(envie?.fiche || {}), ...champs };
  const nom = envie?.nom ?? f.nom ?? "";
  dialogue(`<span class="surtitre">${envie ? "Modifier l'envie" : "Nouvelle envie"}</span><h2>${envie ? esc(envie.nom) : "Vérifiez la fiche"}</h2>
    ${apercu ? `<img src="${apercu}" alt="" class="apercu-envie">` : ""}
    ${!envie && photos.brouillon && !Object.keys(champs).length ? `<p class="muted petit-texte">Tapez le nom du vin : les photos seront gardées avec l'envie.</p>` : ""}
    <div class="form">
      <label class="large">Nom<input name="nom" required value="${esc(nom)}" placeholder="Nom du vin"></label>
      <label>Couleur<select name="couleur"><option value=""></option>${options(REF.couleurs, f.couleur)}</select></label>
      ${CHAMPS_FICHE_ENVIE.map(([k, l]) => `<label>${l}<input name="${k}" value="${esc(f[k] ?? "")}"${k === "millesime" || k === "valeur" ? ' inputmode="decimal"' : ""}></label>`).join("")}
      <label class="large">Notes<textarea name="details" placeholder="Où vous l'avez bu, prix payé, caviste…">${esc(envie?.details || "")}</textarea></label>
    </div>
    <div class="actions"><button class="bouton" data-fermer>Annuler</button><button class="bouton primaire" type="submit">Enregistrer</button></div>`, {
    onSubmit: async (data) => {
      const fiche = { ...f };
      ["couleur", ...CHAMPS_FICHE_ENVIE.map(([k]) => k)].forEach((k) => { fiche[k] = (data[k] || "").trim(); });
      if (fiche.millesime) fiche.millesime = parseInt(fiche.millesime, 10) || "";
      if (fiche.valeur) fiche.valeur = parseFloat(String(fiche.valeur).replace(",", ".").replace(/[^\d.]/g, "")) || "";
      delete fiche.nom;
      const corps = { nom: data.nom, details: data.details, fiche };
      if (envie) {
        await api("PUT", `envies/${envie.id}`, corps);
        route();
      } else {
        const cree = await api("POST", "envies", { ...corps, ...photos });
        location.hash = `#/envies/${cree.id}`;
      }
    },
  });
}

async function pageEnvie(main, id) {
  const e = (await api("GET", "envies")).find((x) => x.id === id);
  if (!e) { location.hash = "#/envies"; return; }
  const f = e.fiche || {};
  const jeton = Date.now();  // les photos peuvent avoir changé depuis l'affichage précédent
  const recto = e.a_photo, versoSeul = !e.a_photo && e.a_photo_verso;
  const prop = (titre, valeur) => valeur || valeur === 0 ? `<div><dt>${titre}</dt><dd>${valeur}</dd></div>` : "";
  main.innerHTML = `
    ${lienRetour("#/envies", "Envies")}
    <div class="fiche">
      <div>
        <div class="photo${recto || versoSeul ? "" : " scene"}" id="cadre-photo">
          ${recto || versoSeul ? `<img src="${urlEnvie(e, versoSeul, jeton)}" alt="Étiquette de ${esc(e.nom)}" id="photo-face" title="Agrandir">`
            : bouteilleSVG({ ...f, nom: e.nom, couleur: f.couleur || "rouge" }, "grand")}
          ${recto && e.a_photo_verso ? `<img src="${urlEnvie(e, true, jeton)}" alt="Contre-étiquette de ${esc(e.nom)}" class="face-verso" id="photo-dos" title="Agrandir" loading="lazy">
            <button type="button" class="retourner" id="retourner" aria-label="Retourner la bouteille" title="Voir le verso">${ic("retourner")}</button>` : ""}</div>
        <div class="actions">
          <label class="bouton petit">${ic("camera")} ${recto ? "Changer la photo" : "Photo de l'étiquette"}<input type="file" accept="image/*" capture="environment" hidden data-face=""></label>
          <label class="bouton petit discret">${ic("camera")} ${e.a_photo_verso ? "Changer le verso" : "Photo du verso"}<input type="file" accept="image/*" capture="environment" hidden data-face="verso"></label>
        </div>
      </div>
      <div class="grille">
        <div class="carte">
          ${f.appellation || f.region ? `<span class="surtitre">${esc([f.appellation, f.region].filter(Boolean).join(" · "))}</span>` : `<span class="surtitre">Envie</span>`}
          <h1>${esc(e.nom)}${f.millesime && !String(e.nom).includes(f.millesime) ? ` <span class="millesime">${esc(f.millesime)}</span>` : ""}</h1>
          ${f.domaine ? `<div class="sous-titre">${esc(f.domaine)}</div>` : ""}
          <div class="etiquettes">${f.couleur ? `${pastille(f.couleur)} ${esc(REF.couleurs[f.couleur] || f.couleur)}` : ""}
            ${e.fait ? `<span class="badge">✓ Fait</span>` : ""}</div>
          ${e.details ? `<p style="white-space:pre-line">${esc(e.details)}</p>` : ""}
          <div class="actions">
            <button class="bouton primaire" id="vers-cave">${ic("plus")} Je l'ai acheté : ajouter à ma cave</button>
            <button class="bouton" id="modifier">${ic("crayon")} Modifier</button>
            <button class="bouton" id="fait">${e.fait ? "Remettre à acheter" : "✓ Marquer comme fait"}</button>
            <button class="bouton discret danger" id="supprimer">Supprimer</button>
          </div>
        </div>
        ${Object.keys(f).length ? `<div class="carte"><h2>Caractéristiques</h2><dl class="proprietes">
          ${prop("Appellation", esc(f.appellation))}${prop("Région", esc(f.region))}${prop("Pays", esc(f.pays))}
          ${prop("Cépages", esc(f.cepages))}${prop("Format", esc(f.format))}${prop("Degré", f.degre ? f.degre + " %" : "")}
          ${prop("Prix estimé", f.valeur ? euros(+f.valeur) : "")}
        </dl>${f.description ? `<p class="muted">${esc(f.description)}</p>` : ""}</div>` : ""}
      </div>
    </div>`;
  const retourner = $("#retourner", main);
  if (retourner) retourner.onclick = () => {
    const cadre = $("#cadre-photo", main);
    const verso = cadre.classList.toggle("cote-verso");
    cadre.classList.remove("pivote");
    void cadre.offsetWidth;
    cadre.classList.add("pivote");
    retourner.title = verso ? "Voir l'étiquette" : "Voir le verso";
  };
  $("#photo-face", main)?.addEventListener("click", () => plein_ecran(urlEnvie(e, versoSeul, jeton), null, e.nom));
  $("#photo-dos", main)?.addEventListener("click", () => plein_ecran(urlEnvie(e, true, jeton), null, "Contre-étiquette"));
  $$("[data-face]", main).forEach((input) => (input.onchange = async () => {
    const fichier = input.files[0];
    if (!fichier) return;
    try {
      await api("PUT", `envies/${e.id}/photo`, { image: await redimensionner(fichier, 1600), face: input.dataset.face });
      route();
    } catch (err) { toast(err.message, true); }
  }));
  $("#modifier", main).onclick = () => formulaireEnvie({ envie: e });
  $("#fait", main).onclick = async () => { await api("PUT", `envies/${e.id}`, { fait: !e.fait }); route(); };
  $("#supprimer", main).onclick = async () => {
    if (!(await confirmer(`Supprimer « ${e.nom} » de vos envies ?`, "Supprimer"))) return;
    await api("DELETE", `envies/${e.id}`);
    location.hash = "#/envies";
  };
  $("#vers-cave", main).onclick = () => {
    // le formulaire d'ajout reprend la fiche de l'envie
    const nom = f.millesime ? e.nom.replace(new RegExp(`\\s*${f.millesime}$`), "") : e.nom;
    const champs = { ...f, nom };
    ajout = { champs, source: "envie" };
    location.hash = "#/vins/nouveau";
  };
}

function telechargerCsv(contenu, nom) {
  // Response.text() strips the BOM, which spreadsheet software uses to detect UTF-8.
  const url = URL.createObjectURL(new Blob([contenu.startsWith("\uFEFF") ? contenu : "\uFEFF" + contenu],
    { type: "text/csv;charset=utf-8" }));
  const lien = document.createElement("a");
  lien.href = url;
  lien.download = nom;
  document.body.append(lien);
  try { lien.click(); } finally { lien.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

async function pageHistorique(main) {
  let requete = 0;
  main.innerHTML = `${enTete("Entrées et sorties", "Historique")}
    <form class="filtres" id="filtres-historique">
      <label>Rechercher<input type="search" name="q" placeholder="Nom ou commentaire"></label>
      <label>Du<input type="date" name="du"></label><label>Au<input type="date" name="au"></label>
      <label>Type<select id="type" name="type">${options({ entree: "Entrées", sortie: "Sorties" }, "", "Entrées et sorties")}</select></label>
      <button class="bouton primaire" type="submit">Filtrer</button><button class="bouton" type="button" id="reset-historique">Réinitialiser</button>
      <button class="bouton" type="button" id="csv-historique" disabled>Exporter l’historique en CSV</button>
    </form>
    <p class="muted" id="statut-historique" role="status"></p><div class="carte defile" id="table"></div>`;
  const formulaire = $("#filtres-historique", main);
  const statut = $("#statut-historique", main);
  const table = $("#table", main);
  const boutonCsv = $("#csv-historique", main);
  let filtres = {};
  let ms = [];
  let affichage = null;
  let exportEnCours = false;
  const charger = async () => {
    const id = ++requete;
    const parametres = new URLSearchParams({ limite: 1000, ...filtres }).toString();
    affichage = null;
    boutonCsv.disabled = true;
    statut.textContent = I18N.t("Chargement…");
    let resultats;
    try {
      resultats = await api("GET", "mouvements?" + parametres);
    } catch {
      if (id === requete) {
        statut.textContent = I18N.t("Impossible de charger l’historique. Vérifiez les dates ou réessayez.");
      }
      return;
    }
    if (id !== requete) return;
    affichage = parametres;
    boutonCsv.disabled = exportEnCours;
    ms = resultats;
    statut.textContent = ms.length === 1000 ? I18N.t("Affichage limité aux 1 000 derniers mouvements correspondants.") : "";
    table.innerHTML = ms.length ? `<table class="tableau empilable"><thead><tr><th>Date</th><th>Boisson</th><th>Mouvement</th><th>Note</th><th>Commentaire</th></tr></thead><tbody>
      ${ms.map((m) => `<tr><td style="white-space:nowrap">${dateFr(m.date)}</td>
        <td>${m.vin_id ? `<a href="#/vins/${m.vin_id}">${esc(m.vin_nom)}</a>` : esc(m.vin_nom)}${m.millesime ? " " + m.millesime : ""}</td>
        <td style="white-space:nowrap"><span class="signe ${m.type}" aria-hidden="true">${m.type === "entree" ? "+" : "−"}</span>${m.quantite} ${esc(I18N.t((m.type === "entree" ? REF.raisons_entree : REF.raisons_sortie)[m.raison] || m.raison))}</td>
        <td>${celluleNote(m)}</td><td>${esc(m.commentaire)}</td></tr>`).join("")}</tbody></table>` : `<p class="vide">Aucun mouvement ne correspond aux filtres.</p>`;

  };
  const appliquer = () => {
    const champs = Object.fromEntries(new FormData(formulaire));
    if (champs.du && champs.au && champs.du > champs.au) {
      ++requete;
      statut.textContent = I18N.t("La date de début doit précéder ou être égale à la date de fin.");
      return;
    }
    filtres = Object.fromEntries(Object.entries(champs).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
    return charger();
  };
  formulaire.onsubmit = (e) => { e.preventDefault(); return appliquer(); };
  $("#type", main).onchange = appliquer;
  $("#reset-historique", main).onclick = () => { formulaire.reset(); return appliquer(); };
  boutonCsv.onclick = async () => {
    if (boutonCsv.disabled || !affichage) return;
    const id = requete;
    exportEnCours = boutonCsv.disabled = true;
    try {
      telechargerCsv(await api("GET", "mouvements.csv?" + affichage), "tessvine-historique.csv");
    } catch {
      if (id === requete) statut.textContent = I18N.t("Impossible de télécharger l’historique.");
    } finally {
      exportEnCours = false;
      boutonCsv.disabled = !affichage;
    }
  };
  activerNoter(table, () => ms, () => charger());
  await charger();
}

async function pageReglages(main) {
  const [r, capteurs, entitesIA, gardes, diagIA, servicesNotif] = await Promise.all([api("GET", "reglages"), api("GET", "ha/capteurs").catch(() => []),
    api("GET", "ia/entites").catch(() => []), api("GET", "ia/gardes").catch(() => null), api("GET", "ia/diagnostic").catch(() => null),
    api("GET", "notifications/services").catch(() => [])]);
  const choixIA = (choisie) => entitesIA.map((e) => `<option value="${esc(e.entity_id)}"${e.entity_id === choisie ? " selected" : ""}>${esc(e.nom)}</option>`).join("");
  CAPACITES = await api("GET", "capacites");
  let etatHA = "";
  if (r.addon || r.ha_url) {
    etatHA = capteurs.length
      ? `<p style="color:var(--ok)">✓ Connecté à Home Assistant (${capteurs.length} capteur(s) de température / humidité trouvé(s)).</p>`
      : `<p style="color:var(--danger)">Home Assistant ne répond pas, ou aucun capteur de température / humidité n'a été trouvé.</p>`;
  }
  main.innerHTML = `${enTete("Tessvine", "Réglages")}
    <div class="grille g2 reglages">
      <div class="carte"><h2>${ic("vins")}Ma cave</h2>
        <form class="form" id="nom-cave">
          <label class="large">Nom de la cave<input name="nom_cave" value="${esc(r.nom_cave)}" maxlength="40" required placeholder="Tessvine"></label>
          <p class="large muted petit-texte" style="margin:0">Affiché en haut de l'application et dans l'onglet. Le nom dans la barre latérale de Home Assistant se change dans Home Assistant.</p>
          <div class="actions large"><button class="bouton primaire" type="submit">Enregistrer</button></div>
        </form></div>
      <div class="carte"><h2>${ic("retour")}Bouton de retour vers Home Assistant</h2>
        <form class="form" id="retour-reglage">
          <label class="large case-a-cocher"><input type="checkbox" name="retour_actif" value="1"${r.retour_actif !== "0" ? " checked" : ""}> Afficher le bouton</label>
          <label>Texte du bouton<input name="retour_libelle" value="${esc(r.retour_libelle || "Aperçu")}" maxlength="30" placeholder="Aperçu"></label>
          <label>Page de destination<input name="retour_lien" value="${esc(r.retour_lien || "/")}" list="retour-pages" maxlength="300" placeholder="/"></label>
          <datalist id="retour-pages"><option value="/">Tableau de bord par défaut</option><option value="/lovelace/0">Aperçu</option>
            <option value="/energy">Énergie</option><option value="/map">Carte</option><option value="/history">Historique</option><option value="/config/dashboard">Paramètres</option></datalist>
          <p class="large muted petit-texte" style="margin:0">Pour un autre tableau de bord, ouvrez-le dans Home Assistant et copiez la fin de son adresse, à partir du « / » (par exemple <code>/tableau-cave/0</code>).
            Le bouton apparaît en haut du menu sur ordinateur, et dans « Plus » sur téléphone.${!r.addon && !r.ha_url ? " Hors module complémentaire, renseignez aussi l'adresse de Home Assistant ci-dessous." : ""}</p>
          <div class="actions large"><button class="bouton" type="button" id="retour-essai">Essayer</button><button class="bouton primaire" type="submit">Enregistrer</button></div>
        </form></div>
      <div class="carte"><h2>${ic("cloche")}Notifications de fin de garde</h2>
        <form class="form" id="notifs">
          <label class="large">Envoyer sur
            <select name="notif_service"><option value="">Désactivées</option>${servicesNotif.map((n) => `<option value="${esc(n)}"${n === r.notif_service ? " selected" : ""}>${esc(n.replace("notify.mobile_app_", "📱 ").replace("notify.", ""))}</option>`).join("")}
            ${r.notif_service && !servicesNotif.includes(r.notif_service) ? `<option selected value="${esc(r.notif_service)}">${esc(r.notif_service)}</option>` : ""}</select></label>
          <p class="large muted petit-texte" style="margin:0">Quand un vin entre dans sa dernière année de garde (« à boire vite »), Home Assistant vous prévient : au plus 2 rappels par vin, à 15 jours d'intervalle. Un vin dont la garde est dépassée n'est plus rappelé.</p>
          <div class="actions large"><button class="bouton" type="button" id="test-notif">Envoyer un test</button><button class="bouton primaire" type="submit">Enregistrer</button></div>
        </form></div>
      <div class="carte"><h2>${ic("maison")}Home Assistant — capteurs par défaut</h2>
        ${r.addon ? `<p class="muted">L'application tourne comme module complémentaire : la connexion à Home Assistant est automatique.</p>`
          : `<p class="muted">Pour afficher la température et l'humidité de la cave, indiquez l'adresse de Home Assistant et un jeton d'accès longue durée (Profil → Sécurité → Jetons d'accès longue durée).</p>`}
        <p class="muted">Les capteurs par défaut s’affichent à l’accueil. Pour attribuer des capteurs à une cave, ouvrez son plan et choisissez « Configurer les capteurs ».</p>
        ${etatHA}
        <form class="form" id="ha">
          ${r.addon ? "" : `<label class="large">Adresse de Home Assistant<input name="ha_url" value="${esc(r.ha_url)}" placeholder="http://homeassistant.local:8123"></label>
          <label class="large">Jeton d'accès<input name="ha_token" type="password" placeholder="${r.ha_token_defini ? "•••••• (inchangé)" : "eyJ0eXAiOi…"}" autocomplete="off"></label>`}
          <label class="large">Capteur de température ${choixCapteur(capteurs, "capteur_temperature", "temperature", r.capteur_temperature)}</label>
          <label>Température min (°C)<input name="temp_min" type="number" step="0.5" value="${esc(r.temp_min)}"></label>
          <label>Température max (°C)<input name="temp_max" type="number" step="0.5" value="${esc(r.temp_max)}"></label>
          <label class="large">Capteur d'humidité ${choixCapteur(capteurs, "capteur_humidite", "humidity", r.capteur_humidite)}</label>
          <label>Humidité min (%)<input name="hum_min" type="number" value="${esc(r.hum_min)}"></label>
          <label>Humidité max (%)<input name="hum_max" type="number" value="${esc(r.hum_max)}"></label>
          <div class="actions large"><button class="bouton primaire" type="submit">Enregistrer</button></div>
        </form></div>
      <div class="carte"><h2>${ic("etincelle")}IA, photos & étiquettes</h2>
        <form class="form" id="photos">
          <label class="large">IA de Home Assistant (lecture d'étiquette, garde)
            <select name="ia_active">${options({ 1: "Activée", 0: "Désactivée" }, r.ia_active)}</select></label>
          <label class="large">Estimation de la garde par l'IA, chaque mois
            <select name="ia_garde_auto">${options({ 1: "Activée", 0: "Désactivée" }, r.ia_garde_auto)}</select></label>
          <div class="large petit-texte" id="etat-gardes"></div>
          <label class="large">IA pour lire les étiquettes
            <select name="ia_entite"><option value="">Automatique${entitesIA.length ? ` (${esc(entitesIA[0].nom)})` : " — aucune IA trouvée"}</option>${choixIA(r.ia_entite)}</select></label>
          <label class="large">IA de secours pour les étiquettes (si la première échoue ou est surchargée)
            <select name="ia_entite_secours"><option value="">Aucune</option>${choixIA(r.ia_entite_secours)}</select></label>
          <label class="large">IA pour estimer la garde et la valeur
            <select name="ia_entite_garde"><option value="">La même que pour les étiquettes</option>${choixIA(r.ia_entite_garde)}</select></label>
          ${entitesIA.length || !diagIA ? "" : `<div class="large petit-texte diagnostic-ia">
            <b>IA trouvées dans Home Assistant</b><br>
            Tâches IA (photos, garde) : <b>aucune</b><br>
            Agents de conversation : ${diagIA.agents_conversation.length ? esc(diagIA.agents_conversation.join(", ")) : "aucun"}<br>
            <span style="color:var(--danger)">${esc(diagIA.conseil)}</span></div>`}
          <p class="large petit-texte" style="margin:0;color:${CAPACITES.ia.possible ? "var(--ok)" : "var(--texte-2)"}">${CAPACITES.ia.possible ? "✓ Lecture d'étiquette disponible" : "Indisponible : " + esc(CAPACITES.ia.raison)}</p>
          <label class="large">Qualité du détourage
            <select name="detourage_qualite">${options({ rapide: "Rapide (modèle de 5 Mo)", standard: "Standard (45 Mo, recommandé)", precis: "Précis (180 Mo, plus lent, 2 Go de mémoire conseillés)" }, r.detourage_qualite)}</select></label>
          <label class="large">Fond par défaut
            <select name="fond_defaut">${options(Object.fromEntries(CAPACITES.fonds.map((f) => [f.id, f.label])), r.fond_defaut)}</select></label>
          <label class="large">Cadrage par défaut
            <select name="cadrage_defaut">${options(Object.fromEntries((CAPACITES.cadrages || []).map((c) => [c.id, c.label])), r.cadrage_defaut)}</select></label>
          ${CAPACITES.detourage ? "" : `<p class="large petit-texte muted" style="margin:0">Le détourage n'est pas disponible sur cette installation : les photos sont gardées telles quelles.${CAPACITES.detourage_raison ? `<br>Raison : ${esc(CAPACITES.detourage_raison)}.` : ""}</p>`}
          <div class="actions large"><button class="bouton primaire" type="submit">Enregistrer</button></div>
        </form>
        <p class="muted petit-texte">Le modèle de détourage est téléchargé une seule fois, au premier usage, puis tout se fait sur votre installation. Pour la lecture d'étiquette, la photo est envoyée à l'IA configurée dans Home Assistant.</p>
      </div>
      <div class="carte"><h2>${ic("maison")}Intégration Home Assistant</h2>
        <p>L'intégration <b>Tessvine</b> (dossier <code>custom_components/cave_a_vin</code>) crée dans Home Assistant :</p>
        <ul><li>des capteurs : bouteilles, valeur, vins à boire, à boire vite…</li>
          <li>la liste de tâches <b>Envies</b> (utilisable avec Assist : « ajoute Chablis à Cave à vin Envies »)</li>
          <li>les actions <code>cave_a_vin.sortir_bouteille</code>, <code>ajouter_bouteilles</code> et <code>suggerer_vin</code>.</li></ul>
        <p class="muted">Adresse à saisir lors de l'ajout de l'intégration : ${r.addon ? "<code>http://&lt;nom d'hôte du module&gt;:8099</code> (visible dans l'onglet Info du module)" : `<code>${esc(location.origin)}</code>`}.</p>
      </div>
      <div class="carte"><h2>${ic("sauvegarde")}Sauvegarde & import</h2>
        <div class="actions">
          <a class="bouton" href="${avecCle("api/export.csv")}" download>Exporter en CSV (Excel)</a>
          <a class="bouton" href="${avecCle("api/export.json")}" download>Sauvegarde complète (JSON)</a></div>
        <hr class="sep">
        <p class="petit-texte" style="margin:0 0 8px">Importer des vins depuis un fichier CSV (colonnes : nom, domaine, appellation, region, couleur, millesime, quantite…)</p>
        <label class="bouton">${ic("entree")} Choisir un fichier CSV<input type="file" accept=".csv,text/csv" id="import-csv" hidden></label>
        <p class="petit-texte" style="margin:16px 0 8px">Restaurer une sauvegarde JSON (remplace toute la cave !)</p>
        <label class="bouton">${ic("sauvegarde")} Choisir une sauvegarde<input type="file" accept=".json,application/json" id="import-json" hidden></label>
      </div>
      <div class="carte"><h2>${ic("info")}Affichage</h2>
        <form class="form" id="affichage">
          <label>Langue<select name="langue">
            <option value=""${!I18N.choix ? " selected" : ""}>Automatique</option>
            <option value="fr"${I18N.choix === "fr" ? " selected" : ""} translate="no">Français</option>
            <option value="en"${I18N.choix === "en" ? " selected" : ""} translate="no">English</option>
            <option value="it"${I18N.choix === "it" ? " selected" : ""} translate="no">Italiano</option></select></label>
          <label>Devise<select name="devise">${Object.entries(I18N.DEVISES).map(([c, sym]) => `<option value="${c}"${c === I18N.devise ? " selected" : ""} translate="no">${sym === c ? c : `${sym} ${c}`}</option>`).join("")}</select></label>
          <p class="large muted petit-texte" style="margin:0">Langue de cet appareil. La devise est celle de toute la cave : elle sert à afficher les prix et à estimer leur valeur avec l'IA.</p>
        </form>
        <div class="large muted petit-texte" id="etat-valeurs" style="margin-top:8px"></div></div>
      <div class="carte"><h2>${ic("info")}À propos</h2>
        <p>Tessvine version ${esc(REF.version)}${r.addon ? " — module complémentaire Home Assistant" : ""}.</p>
        <p class="petit-texte" id="maj-version"></p>
        ${cleAPI.lire() ? `<p>Une clé d'API est mémorisée sur cet appareil. <button class="bouton petit" id="oublier">Oublier la clé</button></p>` : ""}
      </div>
    </div>`;
  api("GET", "version").then((v) => {
    const zone = $("#maj-version", main);
    if (!zone || !v.latest_version) return;
    zone.innerHTML = v.update_available
      ? `<span style="color:var(--attention)">⚠ La version ${esc(v.latest_version)} est disponible.</span> <a href="${esc(v.changelog_url)}" target="_blank" rel="noopener">Voir les nouveautés</a>`
      : `<span style="color:var(--ok)">✓ À jour</span>`;
  }).catch(() => {});
  $("#affichage", main).onchange = async (e) => {
    const f = Object.fromEntries(new FormData(e.currentTarget));
    let reestimer = false;
    if (f.devise !== I18N.devise) {
      const reponse = CAPACITES?.ia_texte?.possible
        ? await choisir("Changer la devise de la cave ?\n\nLes valeurs des vins sont enregistrées dans la devise choisie. Réestimer la valeur de tous les vins dans la nouvelle devise avec l'IA ? Les valeurs actuelles, y compris celles saisies à la main, seront remplacées. Cela peut prendre quelques minutes.",
          [{ cle: "reestimer", libelle: "Changer et réestimer", primaire: true }, { cle: "garder", libelle: "Changer sans réestimer" }])
        : await choisir("Changer la devise de la cave ?\n\nL'IA n'est pas disponible : les valeurs des vins gardent leurs montants actuels, sans conversion. Vous pourrez les réestimer depuis cette page quand l'IA sera disponible.",
          [{ cle: "garder", libelle: "Changer la devise", primaire: true }]);
      if (!reponse) return route();  // annulé : le menu reprend l'ancienne devise
      reestimer = reponse === "reestimer";
    }
    const langue = f.langue || (/^(fr|it)\b/i.exec(navigator.language || "fr")?.[1] || "en");
    try { await api("PUT", "reglages", { langue, devise: f.devise }); }
    catch (err) {
      // la langue de l'appareil reste appliquée, mais la devise doit être enregistrée dans la cave
      if (f.devise !== I18N.devise) { toast(err.message, true); return route(); }
    }
    I18N.regler(f.langue, f.devise);
    if (reestimer) await api("POST", "ia/valeurs", {}).catch((err) => toast(err.message, true, 6000));
    location.reload();
  };
  const etatValeurs = $("#etat-valeurs", main);
  const afficherValeurs = (g) => {
    if (!g) return;
    const erreurs = g.erreurs?.length ? `Réestimation terminée : ${g.erreurs.length} erreur(s) : ${esc(g.erreurs.slice(0, 3).join(" ; "))}` : "";
    etatValeurs.innerHTML = g.en_cours
      ? `Réestimation des valeurs en cours : ${g.fait} / ${g.total} vins…`
      : `${erreurs || (g.termine_le ? "Valeurs réestimées." : "")}
         ${g.ia?.possible ? `<button class="bouton petit" type="button" id="lancer-valeurs">${ic("etincelle")} Réestimer la valeur de tous les vins</button>` : ""}`;
    const bouton = $("#lancer-valeurs", etatValeurs);
    if (bouton) bouton.onclick = async () => {
      if (!await confirmer("Réestimer la valeur de tous les vins avec l'IA ? Les valeurs actuelles, y compris celles saisies à la main, seront remplacées.", "Réestimer")) return;
      try { afficherValeurs(await api("POST", "ia/valeurs", {})); suivreValeurs(); } catch (err) { toast(err.message, true); }
    };
  };
  const suivreValeurs = async () => {
    const g = await api("GET", "ia/valeurs").catch(() => null);
    if (!document.body.contains(etatValeurs)) return;
    afficherValeurs(g);
    if (g?.en_cours) setTimeout(suivreValeurs, 2000);
  };
  suivreValeurs();
  $("#ha", main).onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("PUT", "reglages", Object.fromEntries(new FormData(e.target)));
      toast("Réglages enregistrés");
      route();
    } catch (err) { toast(err.message, true); }
  };
  const etatGardes = $("#etat-gardes", main);
  const afficherGardes = (g) => {
    if (!g) return;
    const derniere = g.derniere ? `Dernier passage : ${dateFr(g.derniere.slice(0, 10))}.` : "Pas encore de passage.";
    etatGardes.innerHTML = g.en_cours
      ? `Estimation en cours : ${g.fait} / ${g.total} vins…`
      : `${derniere}${g.erreurs?.length ? ` ${g.erreurs.length} erreur(s) : ${esc(g.erreurs.slice(0, 3).join(" ; "))}` : ""}
         ${g.ia?.possible ? `<button class="bouton petit" type="button" id="lancer-gardes">${ic("etincelle")} Réestimer la garde de toute la cave maintenant</button>`
           : `<br><span style="color:var(--danger)">IA indisponible : ${esc(g.ia?.raison || "inconnue")}.</span>`}`;
    const bouton = $("#lancer-gardes", etatGardes);
    if (bouton) bouton.onclick = async () => {
      try { afficherGardes(await api("POST", "ia/gardes", {})); suivre(); } catch (err) { toast(err.message, true); }
    };
  };
  const suivre = async () => {
    const g = await api("GET", "ia/gardes").catch(() => null);
    if (!document.body.contains(etatGardes)) return;
    afficherGardes(g);
    if (g?.en_cours) setTimeout(suivre, 2000);
  };
  afficherGardes(gardes);
  if (gardes?.en_cours) setTimeout(suivre, 2000);
  $("#notifs", main).onsubmit = async (e) => {
    e.preventDefault();
    try { await api("PUT", "reglages", Object.fromEntries(new FormData(e.target))); toast("Notifications enregistrées"); }
    catch (err) { toast(err.message, true); }
  };
  $("#test-notif", main).onclick = async () => {
    try { await api("POST", "notifications/test", { service: $("#notifs select", main).value }); toast("Notification de test envoyée"); }
    catch (err) { toast(err.message, true, 6000); }
  };
  $("#retour-reglage", main).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const r2 = await api("PUT", "reglages", { retour_actif: f.retour_actif.checked ? "1" : "0",
        retour_libelle: f.retour_libelle.value.trim() || "Aperçu", retour_lien: f.retour_lien.value.trim() || "/" });
      REF.retour = { actif: r2.retour_actif, libelle: r2.retour_libelle, lien: r2.retour_lien };
      afficherRetour();
      toast("Bouton de retour enregistré");
    } catch (err) { toast(err.message, true); }
  };
  $("#retour-essai", main).onclick = (e) => {
    const f = $("#retour-reglage", main);
    REF.retour = { ...REF.retour, lien: f.retour_lien.value.trim() || "/" };
    allerVersHomeAssistant(e);
  };
  $("#nom-cave", main).onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r2 = await api("PUT", "reglages", Object.fromEntries(new FormData(e.target)));
      REF.nom_cave = r2.nom_cave;
      afficherNomCave(r2.nom_cave);
      toast("Nom enregistré");
    } catch (err) { toast(err.message, true); }
  };
  $("#photos", main).onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("PUT", "reglages", Object.fromEntries(new FormData(e.target)));
      toast("Réglages enregistrés");
      route();
    } catch (err) { toast(err.message, true); }
  };
  $("#import-csv", main).onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const res = await api("POST", "import.csv", undefined, await f.text());
      toast(`${res.vins_crees} vin(s) importé(s)${res.erreurs.length ? ` — ${res.erreurs.length} erreur(s)` : ""}`, !!res.erreurs.length);
      if (res.erreurs.length) console.warn(res.erreurs);
      REF = await api("GET", "referentiel");
    } catch (err) { toast(err.message, true); }
    e.target.value = "";
  };
  $("#import-json", main).onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (await confirmer("Restaurer cette sauvegarde ? Toutes les données actuelles de la cave seront remplacées.", "Restaurer")) {
      try {
        const res = await api("POST", "import.json", JSON.parse(await f.text()));
        toast(`Sauvegarde restaurée : ${res.vins} vin(s), ${res.bouteilles} bouteille(s)`);
        REF = await api("GET", "referentiel");
      } catch (err) { toast(err.message, true); }
    }
    e.target.value = "";
  };
  const oublier = $("#oublier", main);
  if (oublier) oublier.onclick = () => { cleAPI.ecrire(""); route(); };
}

/* ------------------------------------------------------------------ bouton de retour vers Home Assistant
 * Réglages → Affichage : afficher ou non, texte du bouton, page de destination (« / » = tableau de bord par défaut,
 * « /lovelace/0 », « /dashboard-maison/cave »…, ou une adresse complète https://…).
 * Dans le panneau de Home Assistant, Tessvine est dans un cadre (iframe) servi par Home Assistant lui-même : on demande
 * à Home Assistant de changer de page sans tout recharger. Hors de Home Assistant (port 8099), on ouvre l'adresse de
 * Home Assistant indiquée dans les réglages. */
function destinationRetour(retour = REF?.retour || {}) {
  const lien = (retour.lien || "/").trim() || "/";
  if (/^https?:\/\//i.test(lien)) return lien;
  const chemin = lien.startsWith("/") ? lien : "/" + lien;
  if (window.top !== window) return chemin;              // dans Home Assistant : même adresse
  return REF?.ha_url ? REF.ha_url + chemin : null;       // accès direct : il faut l'adresse de Home Assistant
}

function allerVersHomeAssistant(e) {
  const cible = destinationRetour();
  if (!cible) return;
  e?.preventDefault();
  if (window.top !== window && cible.startsWith("/")) {
    try {
      // navigation interne de Home Assistant (comme un lien de son menu)
      window.top.history.pushState(null, "", cible);
      window.top.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
      return;
    } catch { /* cadre d'une autre origine : rechargement complet */ }
  }
  (window.top || window).location.href = cible;
}

function afficherRetour() {
  const r = REF?.retour || {};
  const bouton = $("#retour-ha");
  const cible = destinationRetour(r);
  bouton.hidden = r.actif === "0" || !cible;
  if (bouton.hidden) return;
  bouton.href = cible;
  $("span", bouton).textContent = r.libelle || "Aperçu";
  bouton.title = `Revenir à Home Assistant : ${r.libelle || "Aperçu"}`;
}
$("#retour-ha").addEventListener("click", allerVersHomeAssistant);

/** Nom choisi dans les réglages : logo et titre de l'onglet. */
function afficherNomCave(nom) {
  nom = nom || "Tessvine";
  $(".logo span").textContent = nom;
  document.title = nom;
}

/* ------------------------------------------------------------------ routeur */

const ROUTES = [
  [/^$/, pageAccueil, "accueil"],
  [/^vins$/, pageVins, "vins"],
  [/^ajouter$/, pageAjouter, "ajouter"],
  [/^vins\/nouveau$/, (m, _, p) => pageFormulaire(m, null, p), "vins"],
  [/^vins\/(\d+)$/, (m, id) => pageVin(m, +id), "vins"],
  [/^vins\/(\d+)\/modifier$/, (m, id) => pageFormulaire(m, +id), "vins"],
  [/^caves$/, (m, _, p) => pageCaves(m, null, p), "caves"],
  [/^caves\/(\d+)$/, (m, id, p) => pageCaves(m, +id, p), "caves"],
  [/^ce-soir$/, pageCeSoir, "ce-soir"],
  [/^envies$/, pageEnvies, "envies"],
  [/^envies\/(\d+)$/, (m, id) => pageEnvie(m, +id), "envies"],
  [/^historique$/, pageHistorique, "historique"],
  [/^stats$/, pageStats, "stats"],
  [/^reglages$/, pageReglages, "reglages"],
];

async function route() {
  const [chemin, params = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const main = $("#page");
  const d = $("#dialogue");
  if (d.open) d.close();
  for (const [motif, fn, menu] of ROUTES) {
    const m = chemin.match(motif);
    if (!m) continue;
    if (menu !== "caves") boutonADeplacer = null;  // quitter les plans abandonne le déplacement
    $$("#menu a").forEach((a) => a.classList.toggle("actif", a.dataset.page === menu));
    $("#autres").classList.toggle("actif", ["stats", "envies", "historique", "reglages"].includes(menu));
    $("#menu a.actif")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    try {
      if (!REF) {
        [REF, CAPACITES] = await Promise.all([api("GET", "referentiel"), api("GET", "capacites")]);
        afficherNomCave(REF.nom_cave);
        afficherRetour();
        // langue des notifications et de l'IA : celle de l'appareil qui utilise la cave
        if (REF.langue !== I18N.langue) api("PUT", "reglages", { langue: I18N.langue }).catch(() => {});
        // devise des valeurs : celle de la cave (réglage partagé par tous les appareils) ; à défaut, celle de cet appareil
        if (!REF.devise) api("PUT", "reglages", { devise: I18N.devise }).catch(() => {});
        else if (REF.devise !== I18N.devise) { I18N.devise = REF.devise; I18N.regler(I18N.choix, REF.devise); }
      }
      if (!main.childElementCount) main.innerHTML = `<div class="chargement">Chargement…</div>`;
      await fn(main, m[1], params);
    } catch (err) {
      main.innerHTML = `<div class="carte vide"><h2>Oups</h2><p>${esc(err.message)}</p><a class="bouton" href="#/">Retour à l'accueil</a></div>`;
    }
    return;
  }
  location.hash = "#/";
}

$("#autres").addEventListener("click", feuillePlus);

let derniereRoute = "";
window.addEventListener("hashchange", () => {
  const chemin = location.hash.split("?")[0];
  if (chemin !== derniereRoute) window.scrollTo(0, 0);
  derniereRoute = chemin;
  route();
});
route();
