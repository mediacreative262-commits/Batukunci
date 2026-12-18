/* Batu Kunci UT calculator - isolated, responsive, local-only */
(() => {
  'use strict';
  const WEIGHTS = { A: 4, 'A-': 3.5, B: 3, 'B-': 2.5, C: 2, 'C-': 1.5, D: 1, E: 0 };
  const fmt = value => Number(value || 0).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = value => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const makeId = () => `course_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;

  function calculate(course) {
    const tuton = course.tutonMode === 'manual'
      ? num(course.attendance) * .20 + num(course.discussion) * .30 + num(course.assignment) * .50
      : num(course.tutonTotal);
    const count = Math.max(0, num(course.count));
    const correct = Math.max(0, num(course.correct));
    const uas = count > 0 ? (correct / count) * 100 : 0;
    let final, reason;
    if (uas < 30) {
      final = uas;
      reason = 'UAS di bawah 30: nilai Tuton tidak membantu (aturan infografik).';
    } else if (uas > tuton) {
      final = uas;
      reason = 'UAS lebih tinggi daripada Tuton: nilai akhir memakai UAS saja (aturan infografik).';
    } else {
      const tutonWeight = course.type === 'practicum' ? .60 : .30;
      final = tuton * tutonWeight + uas * (1 - tutonWeight);
      reason = `Perhitungan: Tuton ${fmt(tuton)} × ${tutonWeight * 100}% + UAS ${fmt(uas)} × ${(1 - tutonWeight) * 100}%.`;
    }
    final = Math.max(0, Math.min(100, final));
    const grade = final >= 70 ? 'A' : final >= 65 ? 'A-' : final >= 60 ? 'B' : final >= 50 ? 'B-' : final >= 45 ? 'C' : final >= 40 ? 'C-' : final >= 30 ? 'D' : 'E';
    const tutonWeight = course.type === 'practicum' ? .60 : .30;
    return { tuton, uas, final, grade, mutu: WEIGHTS[grade], reason, tutonContribution: tutonWeight * tuton, uasContribution: (1 - tutonWeight) * uas };
  }

  function newCourse() {
    return { id: makeId(), name: '', sks: '3', type: 'normal', tutonMode: 'total', tutonTotal: '0', attendance: '0', discussion: '0', assignment: '0', count: '45', correct: '0' };
  }

  function init(root) {
    if (root.dataset.utReady === 'true') return;
    root.dataset.utReady = 'true';
    let courses = [];
    const one = selector => root.querySelector(selector);
    const valueOut = (container, key, value) => {
      const node = container.querySelector(`[data-ut-out="${key}"]`);
      if (node) node.textContent = value;
    };

    function courseMarkup(course, index) {
      const result = calculate(course);
      const tutonTotalStyle = course.tutonMode === 'total' ? '' : 'hidden';
      const tutonManualStyle = course.tutonMode === 'manual' ? '' : 'hidden';
      return `<article class="ut-course" data-course-id="${escapeHtml(course.id)}">
        <div class="ut-course-head"><strong>Mata kuliah ${index + 1}</strong><div class="ut-course-actions"><span class="ut-grade-pill ${result.grade === 'E' ? 'bad' : result.grade === 'D' ? 'warn' : ''}" data-ut-grade>${result.grade}</span><button class="ut-button ut-button-danger" type="button" data-ut-action="remove" data-course-id="${escapeHtml(course.id)}" aria-label="Hapus mata kuliah ${index + 1}">Hapus</button></div></div>
        <div class="ut-grid">
          <div class="ut-field"><label>Nama mata kuliah</label><input type="text" data-ut-key="name" data-course-id="${escapeHtml(course.id)}" value="${escapeHtml(course.name)}" placeholder="Contoh: Pengantar Bisnis" autocomplete="off"></div>
          <div class="ut-field"><label>Jenis mata kuliah</label><select data-ut-key="type" data-course-id="${escapeHtml(course.id)}"><option value="normal" ${course.type === 'normal' ? 'selected' : ''}>Biasa (30% Tuton / 70% UAS)</option><option value="practicum" ${course.type === 'practicum' ? 'selected' : ''}>Berpraktikum (60% Tuton / 40% UAS)</option></select></div>
          <div class="ut-field"><label>Jumlah SKS</label><input type="number" min="0" max="99" step="1" inputmode="numeric" data-ut-key="sks" data-course-id="${escapeHtml(course.id)}" value="${escapeHtml(course.sks)}"></div>
          <div class="ut-field"><label>Jumlah soal UAS</label><input type="number" min="1" max="999" step="1" inputmode="numeric" data-ut-key="count" data-course-id="${escapeHtml(course.id)}" value="${escapeHtml(course.count)}"></div>
          <div class="ut-field"><label>Jawaban benar</label><input type="number" min="0" max="999" step="1" inputmode="numeric" data-ut-key="correct" data-course-id="${escapeHtml(course.id)}" value="${escapeHtml(course.correct)}"></div>
        </div>
        <div class="ut-field ut-field-wide"><label>Metode input nilai Tuton</label><select data-ut-key="tutonMode" data-course-id="${escapeHtml(course.id)}"><option value="total" ${course.tutonMode === 'total' ? 'selected' : ''}>Nilai total dari aplikasi Tuton</option><option value="manual" ${course.tutonMode === 'manual' ? 'selected' : ''}>Hitung manual (Kehadiran, Diskusi, Tugas)</option></select></div>
        <div class="ut-grid ut-field-wide" data-ut-total-fields ${tutonTotalStyle}><div class="ut-field"><label>Nilai total Tuton (0–100)</label><input type="number" min="0" max="100" step="0.01" inputmode="decimal" data-ut-key="tutonTotal" data-course-id="${escapeHtml(course.id)}" value="${escapeHtml(course.tutonTotal)}" placeholder="Contoh: 84"></div></div>
        <div class="ut-grid ut-field-wide" data-ut-manual-fields ${tutonManualStyle}>
          <div class="ut-field"><label>Nilai kehadiran (20%)</label><input type="number" min="0" max="100" step="0.01" inputmode="decimal" data-ut-key="attendance" data-course-id="${escapeHtml(course.id)}" value="${escapeHtml(course.attendance)}"></div>
          <div class="ut-field"><label>Nilai diskusi (30%)</label><input type="number" min="0" max="100" step="0.01" inputmode="decimal" data-ut-key="discussion" data-course-id="${escapeHtml(course.id)}" value="${escapeHtml(course.discussion)}"></div>
          <div class="ut-field"><label>Nilai tugas (50%)</label><input type="number" min="0" max="100" step="0.01" inputmode="decimal" data-ut-key="assignment" data-course-id="${escapeHtml(course.id)}" value="${escapeHtml(course.assignment)}"></div>
        </div>
        <div class="ut-result">
          <div class="ut-result-row"><span>Nilai total Tuton</span><b data-ut-out="tuton">${fmt(result.tuton)}</b></div>
          <div class="ut-result-row"><span>Nilai UAS (${num(course.correct)} dari ${num(course.count)} soal)</span><b data-ut-out="uas">${fmt(result.uas)}</b></div>
          <div class="ut-result-row"><span>Kontribusi Tuton</span><b data-ut-out="tutonPart">${fmt(result.tutonContribution)}</b></div>
          <div class="ut-result-row"><span>Kontribusi UAS</span><b data-ut-out="uasPart">${fmt(result.uasContribution)}</b></div>
          <div class="ut-result-row"><strong>Nilai akhir</strong><b data-ut-out="final">${fmt(result.final)} (${result.grade})</b></div>
          <div class="ut-result-row"><span>Bobot mutu</span><b data-ut-out="mutu">${fmt(result.mutu)}</b></div>
          <div class="ut-result-reason" data-ut-out="reason">${escapeHtml(result.reason)}</div>
        </div>
      </article>`;
    }

    function updateCard(course) {
      const card = Array.from(root.querySelectorAll('[data-course-id]')).find(el => el.classList.contains('ut-course') && el.dataset.courseId === course.id);
      if (!card) return;
      const result = calculate(course);
      valueOut(card, 'tuton', fmt(result.tuton));
      valueOut(card, 'uas', fmt(result.uas));
      valueOut(card, 'tutonPart', fmt(result.tutonContribution));
      valueOut(card, 'uasPart', fmt(result.uasContribution));
      valueOut(card, 'final', `${fmt(result.final)} (${result.grade})`);
      valueOut(card, 'mutu', fmt(result.mutu));
      valueOut(card, 'reason', result.reason);
      const grade = card.querySelector('[data-ut-grade]');
      if (grade) { grade.textContent = result.grade; grade.className = `ut-grade-pill${result.grade === 'E' ? ' bad' : result.grade === 'D' ? ' warn' : ''}`; }
      const uasLabel = card.querySelector('[data-ut-out="uas"]')?.parentElement?.querySelector('span');
      if (uasLabel) uasLabel.textContent = `Nilai UAS (${num(course.correct)} dari ${num(course.count)} soal)`;
      updateSummary();
    }

    function updateSummary() {
      let totalSks = 0, totalMutu = 0;
      const rows = [];
      courses.forEach(course => {
        const result = calculate(course), sks = Math.max(0, num(course.sks));
        totalSks += sks; totalMutu += sks * result.mutu;
        rows.push(`<tr><td>${escapeHtml(course.name || 'Belum diisi')}</td><td>${sks}</td><td>${fmt(result.final)}</td><td><strong>${result.grade}</strong></td><td>${fmt(result.mutu)}</td></tr>`);
      });
      one('[data-ut-total-sks]').textContent = String(totalSks);
      one('[data-ut-total-mutu]').textContent = fmt(totalMutu);
      one('[data-ut-ips]').textContent = totalSks ? fmt(totalMutu / totalSks) : '0,00';
      one('[data-ut-summary-rows]').innerHTML = rows.length ? rows.join('') : '<tr><td colspan="5">Belum ada data.</td></tr>';
      one('[data-ut-summary-hint]').textContent = totalSks ? `IPS dihitung dari ${courses.length} mata kuliah dengan total ${totalSks} SKS.` : 'Isi data mata kuliah untuk melihat hasil perhitungan.';
    }

    function render() {
      one('[data-ut-courses]').innerHTML = courses.map(courseMarkup).join('');
      updateSummary();
    }

    function addCourse() { courses.push(newCourse()); render(); }

    one('[data-ut-add]').addEventListener('click', addCourse);
    one('[data-ut-courses]').addEventListener('input', event => {
      const target = event.target;
      const id = target.dataset.courseId, key = target.dataset.utKey;
      if (!id || !key) return;
      const course = courses.find(item => item.id === id);
      if (!course) return;
      course[key] = target.value;
      updateCard(course);
    });
    one('[data-ut-courses]').addEventListener('change', event => {
      const target = event.target;
      const id = target.dataset.courseId, key = target.dataset.utKey;
      if (!id || !key) return;
      const course = courses.find(item => item.id === id);
      if (!course) return;
      course[key] = target.value;
      if (key === 'type' || key === 'tutonMode') render();
      else updateCard(course);
    });
    one('[data-ut-courses]').addEventListener('click', event => {
      const button = event.target.closest('[data-ut-action="remove"]');
      if (!button) return;
      courses = courses.filter(item => item.id !== button.dataset.courseId);
      render();
    });
    addCourse();
  }

  function boot() { document.querySelectorAll('[data-ut-calculator]').forEach(init); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
