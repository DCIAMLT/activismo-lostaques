import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getFirestore,
  collection,
  addDoc,
  doc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  increment,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// ==========================================
// 1. CONFIGURACIÓN DE FIREBASE
// ==========================================
const firebaseConfig = {
  apiKey: "AIzaSyB-R25it8Mc-ArlrttrKBBVevtJIIlLDtI",
  authDomain: "activismo-municipal.firebaseapp.com",
  projectId: "activismo-municipal",
  storageBucket: "activismo-municipal.firebasestorage.app",
  messagingSenderId: "257830966933",
  appId: "1:257830966933:web:fb6130297840053b17ad9c"
};

// Cambia este PIN por la clave secreta que acuerdes con la coordinación
const ADMIN_PIN = "2026";

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const activitiesRef = collection(db, "actividades");

// ==========================================
// 2. ESTADO LOCAL DEL TELÉFONO
// ==========================================
const STORAGE_KEYS = {
  ownerToken: "activismo_owner_token",
  attended: "activismo_attended_ids",
  created: "activismo_created_ids",
  adminSession: "activismo_admin_active"
};

function getOrCreateOwnerToken() {
  let token = localStorage.getItem(STORAGE_KEYS.ownerToken);
  if (!token) {
    token = "dev_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem(STORAGE_KEYS.ownerToken, token);
  }
  return token;
}

function getIdSet(key) {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) || "[]"));
  } catch {
    return new Set();
  }
}

function saveIdSet(key, setObj) {
  localStorage.setItem(key, JSON.stringify([...setObj]));
}

const ownerToken = getOrCreateOwnerToken();
let attendedIds = getIdSet(STORAGE_KEYS.attended);
let createdIds = getIdSet(STORAGE_KEYS.created);
let isAdmin = sessionStorage.getItem(STORAGE_KEYS.adminSession) === "true";

let allActivities = [];
let currentTab = "upcoming";
let pendingAttendId = null;
let pendingReportId = null;

// ==========================================
// 3. UTILIDADES DE FECHA Y FORMATO
// ==========================================
function parseActivityDateTime(dateStr, timeStr = "23:59") {
  const [y, m, d] = (dateStr || "2000-01-01").split("-").map(Number);
  const [hh, mm] = (timeStr || "23:59").split(":").map(Number);
  return new Date(y, m - 1, d, hh, mm, 0);
}

function formatDateHuman(dateStr) {
  if (!dateStr) return "";
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString("es-VE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
  });
}

function formatTime12h(timeStr) {
  if (!timeStr) return "";
  const [hh, mm] = timeStr.split(":").map(Number);
  const suffix = hh >= 12 ? "PM" : "AM";
  const h12 = hh % 12 || 12;
  return `${h12}:${String(mm).padStart(2, "0")} ${suffix}`;
}

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add("hidden"), 2800);
}

function openModal(id) {
  document.getElementById(id).classList.remove("hidden");
}

function closeModal(id) {
  document.getElementById(id).classList.add("hidden");
}

function updateAdminUI() {
  const banner = document.getElementById("adminBanner");
  const icon = document.getElementById("adminIcon");
  const label = document.getElementById("adminLabel");
  if (isAdmin) {
    banner.classList.remove("hidden");
    icon.textContent = "🔓";
    label.textContent = "Coordinación Activa";
  } else {
    banner.classList.add("hidden");
    icon.textContent = "🔒";
    label.textContent = "Coordinación";
  }
  renderActivities();
}

// ==========================================
// 4. CLASIFICACIÓN Y RENDERIZADO
// ==========================================
function getCategory(act) {
  if (act.status === "cancelled") return "cancelled";
  const dt = parseActivityDateTime(act.date, act.time);
  return dt >= new Date() ? "upcoming" : "history";
}

function renderActivities() {
  const listEl = document.getElementById("activitiesList");
  const emptyEl = document.getElementById("emptyState");
  const search = document.getElementById("searchInput").value.trim().toLowerCase();
  const parish = document.getElementById("parishFilter").value;

  const counts = { upcoming: 0, history: 0, cancelled: 0 };
  allActivities.forEach((a) => counts[getCategory(a)]++);

  document.getElementById("countUpcoming").textContent = counts.upcoming;
  document.getElementById("countHistory").textContent = counts.history;
  document.getElementById("countCancelled").textContent = counts.cancelled;

  let filtered = allActivities.filter((act) => {
    if (getCategory(act) !== currentTab) return false;
    if (parish && act.parish !== parish) return false;
    if (search) {
      const hay = `${act.title} ${act.location} ${act.responsible} ${act.parish}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  // Próximas ordenadas de la más cercana a la más lejana; historial al revés
  filtered.sort((a, b) => {
    const da = parseActivityDateTime(a.date, a.time).getTime();
    const dbTime = parseActivityDateTime(b.date, b.time).getTime();
    return currentTab === "upcoming" ? da - dbTime : dbTime - da;
  });

  if (filtered.length === 0) {
    listEl.innerHTML = "";
    emptyEl.classList.remove("hidden");
    return;
  }

  emptyEl.classList.add("hidden");

  listEl.innerHTML = filtered
    .map((act) => {
      const cat = getCategory(act);
      const isAttending = attendedIds.has(act.id);
      const canManage = isAdmin || createdIds.has(act.id) || act.ownerToken === ownerToken;
      const count = Math.max(0, Number(act.attendeesCount || 0));

      const statusText =
        cat === "cancelled" ? "Cancelada" : cat === "history" ? "Realizada" : "Próxima";
      const statusClass =
        cat === "cancelled"
          ? "status-cancelled"
          : cat === "history"
          ? "status-history"
          : "status-upcoming";

      const directivesHtml = (act.directives || [])
        .map((d) => `<span class="directive-tag">${escapeHtml(d)}</span>`)
        .join("");

      const reportHtml =
        isAdmin && act.reportText
          ? `<div class="report-box">
              <strong>📝 Reporte (${escapeHtml(act.reportRating || "Evaluada")}):</strong><br/>
              ${escapeHtml(act.reportText)}
             </div>`
          : "";

      return `
        <article class="card ${cat}">
          <div class="card-top">
            <h3 class="card-title">${escapeHtml(act.title)}</h3>
            <span class="status-badge ${statusClass}">${statusText}</span>
          </div>

          <div class="card-meta">
            <div class="meta-item"><span>📅</span> <span>${escapeHtml(formatDateHuman(act.date))}</span></div>
            <div class="meta-item"><span>⏰</span> <span>${escapeHtml(formatTime12h(act.time))}</span></div>
            <div class="meta-item"><span>📍</span> <span><strong>${escapeHtml(act.parish)}:</strong> ${escapeHtml(act.location)}</span></div>
            <div class="meta-item"><span>👤</span> <span><strong>Resp:</strong> ${escapeHtml(act.responsible)}</span></div>
          </div>

          ${directivesHtml ? `<div class="directives-row">${directivesHtml}</div>` : ""}
          ${act.notes ? `<p class="card-notes">ℹ️ ${escapeHtml(act.notes)}</p>` : ""}
          ${reportHtml}

          <div class="card-footer">
            <div class="attendance-wrap">
              <span class="count-pill">👥 ${count} ${count === 1 ? "confirmado" : "confirmados"}</span>
              ${
                cat === "upcoming"
                  ? `<button class="btn btn-attend ${isAttending ? "attending" : ""}" data-action="attend" data-id="${act.id}">
                      ${isAttending ? "✓ Cancelar mi asistencia" : "Voy a asistir"}
                     </button>`
                  : ""
              }
            </div>

            <div class="card-actions">
              ${
                cat !== "cancelled"
                  ? `<button class="btn btn-whatsapp btn-sm" data-action="share" data-id="${act.id}">WhatsApp</button>`
                  : ""
              }
              ${
                isAdmin && cat !== "cancelled"
                  ? `<button class="btn btn-secondary btn-sm" data-action="report" data-id="${act.id}">📝 Reporte</button>`
                  : ""
              }
              ${
                canManage && cat !== "cancelled"
                  ? `<button class="btn btn-danger-outline btn-sm" data-action="cancel" data-id="${act.id}">Cancelar</button>`
                  : ""
              }
              ${
                isAdmin
                  ? `<button class="btn btn-danger-outline btn-sm" data-action="delete" data-id="${act.id}" title="Eliminar definitivamente">🗑️</button>`
                  : ""
              }
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

// ==========================================
// 5. CONEXIÓN EN TIEMPO REAL CON FIRESTORE
// ==========================================
const q = query(activitiesRef, orderBy("date", "asc"));
onSnapshot(
  q,
  (snapshot) => {
    document.getElementById("loadingState").classList.add("hidden");
    allActivities = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderActivities();
  },
  (err) => {
    console.error("Error Firestore:", err);
    document.getElementById("loadingState").innerHTML =
      "<p>No se pudo conectar con la base de datos. Revisa tu conexión o las reglas de Firestore.</p>";
  }
);

// ==========================================
// 6. WHATSAPP (INDIVIDUAL Y AGENDA)
// ==========================================
function shareSingleActivity(act) {
  const directives = (act.directives || []).join(", ");
  const text = [
    `📢 *CONVOCATORIA DE ACTIVISMO*`,
    ``,
    `🔹 *Actividad:* ${act.title}`,
    `📅 *Fecha:* ${formatDateHuman(act.date)}`,
    `⏰ *Hora:* ${formatTime12h(act.time)}`,
    `📍 *Lugar:* ${act.parish} — ${act.location}`,
    `👤 *Responsable:* ${act.responsible}`,
    directives ? `🏛️ *Convocados:* ${directives}` : "",
    act.notes ? `📝 *Notas:* ${act.notes}` : "",
    ``,
    `✅ Confirma tu asistencia (de forma anónima) aquí:`,
    window.location.href
  ]
    .filter((line, idx, arr) => line !== "" || (arr[idx - 1] !== "" && idx > 0))
    .join("\n");

  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank");
}

function shareAgendaByDays(days) {
  const now = new Date();
  const limit = new Date();
  limit.setDate(now.getDate() + days);

  const list = allActivities
    .filter((act) => {
      if (getCategory(act) !== "upcoming") return false;
      const dt = parseActivityDateTime(act.date, act.time);
      return dt >= now && dt <= limit;
    })
    .sort((a, b) => parseActivityDateTime(a.date, a.time) - parseActivityDateTime(b.date, b.time));

  if (list.length === 0) {
    showToast(`No hay actividades programadas para los próximos ${days} días.`);
    return;
  }

  const label = days === 3 ? "PRÓXIMOS 3 DÍAS" : days === 7 ? "SEMANAL" : "MENSUAL";
  const lines = [
    `🗓️ *AGENDA DE ACTIVISMO (${label})*`,
    `Municipio Los Taques`,
    ``
  ];

  list.forEach((act, i) => {
    lines.push(
      `*${i + 1}. ${act.title}*`,
      `📅 ${formatDateHuman(act.date)} | ⏰ ${formatTime12h(act.time)}`,
      `📍 ${act.parish} — ${act.location}`,
      `👤 Resp: ${act.responsible}`,
      ``
    );
  });

  lines.push(`📲 Detalles y confirmación anónima:`, window.location.href);
  window.open(`https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`, "_blank");
  closeModal("shareAgendaModal");
}

// ==========================================
// 7. EVENTOS DE LA INTERFAZ
// ==========================================
document.querySelectorAll("[data-close]").forEach((el) => {
  el.addEventListener("click", () => closeModal(el.dataset.close));
});

document.getElementById("btnOpenNewModal").addEventListener("click", () => {
  openModal("newActivityModal");
});

document.getElementById("btnOpenShareModal").addEventListener("click", () => {
  openModal("shareAgendaModal");
});

document.querySelectorAll("[data-share-days]").forEach((btn) => {
  btn.addEventListener("click", () => shareAgendaByDays(Number(btn.dataset.shareDays)));
});

// Pestañas
document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    currentTab = tab.dataset.tab;
    renderActivities();
  });
});

document.getElementById("searchInput").addEventListener("input", renderActivities);
document.getElementById("parishFilter").addEventListener("change", renderActivities);

// Crear actividad
document.getElementById("activityForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btnSubmitActivity");
  btn.disabled = true;
  btn.textContent = "Publicando...";

  const directives = [...document.querySelectorAll('input[name="directives"]:checked')].map(
    (c) => c.value
  );

  const payload = {
    title: document.getElementById("actTitle").value.trim(),
    date: document.getElementById("actDate").value,
    time: document.getElementById("actTime").value,
    parish: document.getElementById("actParish").value,
    location: document.getElementById("actLocation").value.trim(),
    responsible: document.getElementById("actResponsible").value.trim(),
    directives,
    notes: document.getElementById("actNotes").value.trim(),
    status: "active",
    attendeesCount: 0,
    ownerToken,
    reportRating: "",
    reportText: "",
    createdAt: serverTimestamp()
  };

  try {
    const docRef = await addDoc(activitiesRef, payload);
    createdIds.add(docRef.id);
    saveIdSet(STORAGE_KEYS.created, createdIds);
    e.target.reset();
    closeModal("newActivityModal");
    showToast("Actividad publicada en tiempo real.");
  } catch (err) {
    console.error(err);
    showToast("Error al guardar la actividad.");
  } finally {
    btn.disabled = false;
    btn.textContent = "Publicar actividad";
  }
});

// Acciones dentro de las tarjetas
document.getElementById("activitiesList").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const { action, id } = btn.dataset;
  const act = allActivities.find((a) => a.id === id);
  if (!act) return;

  if (action === "attend") {
    if (attendedIds.has(id)) {
      try {
        await updateDoc(doc(db, "actividades", id), { attendeesCount: increment(-1) });
        attendedIds.delete(id);
        saveIdSet(STORAGE_KEYS.attended, attendedIds);
        showToast("Asistencia cancelada.");
        renderActivities();
      } catch (err) {
        console.error(err);
        showToast("No se pudo actualizar tu asistencia.");
      }
    } else {
      pendingAttendId = id;
      document.getElementById("confirmAttendText").textContent =
        `¿Está usted seguro de poder asistir a "${act.title}"? Verifique su disponibilidad antes de confirmar.`;
      openModal("confirmAttendModal");
    }
  } else if (action === "share") {
    shareSingleActivity(act);
  } else if (action === "cancel") {
    if (!confirm(`¿Seguro que deseas cancelar/suspender "${act.title}"?`)) return;
    try {
      await updateDoc(doc(db, "actividades", id), { status: "cancelled" });
      showToast("Actividad marcada como cancelada.");
    } catch (err) {
      console.error(err);
      showToast("Error al cancelar la actividad.");
    }
  } else if (action === "delete") {
    if (!confirm(`¿Eliminar definitivamente "${act.title}"? Esta acción no se puede deshacer.`)) return;
    try {
      await deleteDoc(doc(db, "actividades", id));
      showToast("Actividad eliminada.");
    } catch (err) {
      console.error(err);
      showToast("Error al eliminar la actividad.");
    }
  } else if (action === "report") {
    pendingReportId = id;
    document.getElementById("reportActivityTitle").textContent = act.title;
    document.getElementById("reportRating").value = act.reportRating || "Excelente";
    document.getElementById("reportText").value = act.reportText || "";
    openModal("reportModal");
  }
});

// Confirmar asistencia anónima
document.getElementById("btnConfirmAttendYes").addEventListener("click", async () => {
  if (!pendingAttendId) return;
  try {
    await updateDoc(doc(db, "actividades", pendingAttendId), { attendeesCount: increment(1) });
    attendedIds.add(pendingAttendId);
    saveIdSet(STORAGE_KEYS.attended, attendedIds);
    closeModal("confirmAttendModal");
    showToast("¡Asistencia confirmada de forma anónima!");
    renderActivities();
  } catch (err) {
    console.error(err);
    showToast("Error al confirmar asistencia.");
  } finally {
    pendingAttendId = null;
  }
});

// Guardar reporte (solo coordinación)
document.getElementById("reportForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!pendingReportId) return;
  try {
    await updateDoc(doc(db, "actividades", pendingReportId), {
      reportRating: document.getElementById("reportRating").value,
      reportText: document.getElementById("reportText").value.trim()
    });
    closeModal("reportModal");
    showToast("Reporte guardado.");
  } catch (err) {
    console.error(err);
    showToast("Error al guardar el reporte.");
  }
});

// Login / Logout Coordinación
document.getElementById("btnAdminToggle").addEventListener("click", () => {
  if (isAdmin) {
    isAdmin = false;
    sessionStorage.removeItem(STORAGE_KEYS.adminSession);
    updateAdminUI();
    showToast("Saliste del modo coordinación.");
  } else {
    document.getElementById("adminPinError").classList.add("hidden");
    document.getElementById("adminPinInput").value = "";
    openModal("adminLoginModal");
  }
});

document.getElementById("btnLogoutAdmin").addEventListener("click", () => {
  isAdmin = false;
  sessionStorage.removeItem(STORAGE_KEYS.adminSession);
  updateAdminUI();
  showToast("Saliste del modo coordinación.");
});

document.getElementById("adminLoginForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const pin = document.getElementById("adminPinInput").value.trim();
  if (pin === ADMIN_PIN) {
    isAdmin = true;
    sessionStorage.setItem(STORAGE_KEYS.adminSession, "true");
    closeModal("adminLoginModal");
    updateAdminUI();
    showToast("Modo Coordinación activado.");
  } else {
    document.getElementById("adminPinError").classList.remove("hidden");
  }
});

updateAdminUI();
