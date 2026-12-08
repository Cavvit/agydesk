/* ===== AgyDesk Canlı Etkileşimli Demo — Sıfır Kişisel Veri, 4 Evrensel Çalışma Alanı ===== */
(() => {
  const THEMES = [
    { id: 'obsidian',      name: 'Obsidian',       cat: 'Koyu',  bg: '#0f1110', cu: '#e0a458' },
    { id: 'forest',        name: 'Forest',         cat: 'Koyu',  bg: '#0f1713', cu: '#52b788' },
    { id: 'ergo-forest',   name: 'Forest Dusk ⇄',  cat: 'Koyu',  bg: '#171d1a', cu: '#88bc6e' },
    { id: 'gruvbox',       name: 'Gruvbox',        cat: 'Koyu',  bg: '#1b1d1d', cu: '#c99230' },
    { id: 'ergo-charcoal', name: 'Charcoal ⇄',     cat: 'Koyu',  bg: '#151412', cu: '#dfa844' },
    { id: 'nord',          name: 'Nord',           cat: 'Koyu',  bg: '#161b22', cu: '#6ea5d1' },
    { id: 'solarized',     name: 'Solarized',      cat: 'Koyu',  bg: '#00212b', cu: '#2aa198' },
    { id: 'tokyo',         name: 'Tokyo Night',    cat: 'Koyu',  bg: '#1c1e2a', cu: '#82aaff' },
    { id: 'cyberpunk',     name: 'Cyberpunk',      cat: 'Koyu',  bg: '#130e24', cu: '#f72585' },
    { id: 'ergo-rose',     name: 'Rosé Dusk ⇄',    cat: 'Koyu',  bg: '#1a1721', cu: '#d9919b' },
    { id: 'mono-dark',     name: 'Mono Dark',      cat: 'Koyu',  bg: '#000000', cu: '#ffffff' },
    { id: 'sepia',         name: 'Papirüs Sepya',  cat: 'Açık',  bg: '#f1ebdd', cu: '#824f1a' },
    { id: 'ergo-sage',     name: 'Sage Mist ⇄',    cat: 'Açık',  bg: '#e6ede5', cu: '#2f664d' },
    { id: 'ergo-nordday',  name: 'Nordic Day ⇄',   cat: 'Açık',  bg: '#e7edf4', cu: '#2e6094' },
    { id: 'eink',          name: 'E-Ink Kağıt',    cat: 'Açık',  bg: '#f4f4ee', cu: '#1b4a2c' },
    { id: 'ergo-eink',     name: 'E-Ink Crisp ⇄',  cat: 'Açık',  bg: '#ecece4', cu: '#1a4d30' },
    { id: 'mono-light',    name: 'Mono Light',     cat: 'Açık',  bg: '#ffffff', cu: '#000000' },
  ];

  const WORKSPACES = {
    all:      { label: 'Tüm Çalışma Alanları', color: '#e0a458' },
    dev:      { label: '🚀 Yazılım & Ürün',    color: '#79c0ff' },
    research: { label: '🔬 Araştırma & Bilgi', color: '#88bc6e' },
    personal: { label: '🧭 Kişisel & Planlama',color: '#dfa844' },
    learn:    { label: '📚 Öğrenme & Beceriler',color: '#d9919b' },
  };

  const NOTES = {
    'mimari': {
      id: 'mimari',
      title: 'Mimari-Kararlar.md',
      ws: 'dev',
      tags: ['#mimari', '#rust', '#yerel-oncelikli'],
      updated: 'Bugün 10:15',
      links: ['yerel-ai', 'api-tasarim', 'zihin-agaci'],
      html: `
        <p>Uygulama çekirdeği <b>yerel-öncelikli (local-first)</b> prensibiyle tasarlandı: tüm notlar düz Markdown dosyalarında, indeks ve hafıza grafı ise tek bir SQLite + FTS5 veritabanında tutulur.</p>
        <h3>Temel Kararlar</h3>
        <ul>
          <li><b>Sıfır Bulut Zorunluluğu:</b> Çevrimdışı çalışma tam desteklenir; bulut AI yalnızca istendiğinde çağrılır.</li>
          <li><b>Hızlı Başlatma:</b> Native WebView2 kabuğu ile <code>&lt; 250 ms</code> soğuk açılış hedefi.</li>
          <li><b>Bağlantılı Bilgi:</b> İlgili karşılaştırma için [[yerel-ai|Yerel-AI-Karsilastirma]] ve [[api-tasarim|API-Tasarim-Notlari]] belgelerine bak.</li>
        </ul>
        <h3>Sonraki Adım</h3>
        <p>[[zihin-agaci|Zihin-Agaci-Kavramlari]] üzerinden adaptif token kapısını doğrulamak ve [[surum-liste|Surum-Kontrol-Listesi]] maddelerini kapatmak.</p>
      `,
      scratch: 'Örnek not: Bu alan canlı düzenlenebilir — kendi fikrini yazıp diğer sekmelere geçebilirsin.'
    },
    'api-tasarim': {
      id: 'api-tasarim',
      title: 'API-Tasarim-Notlari.md',
      ws: 'dev',
      tags: ['#api', '#performans'],
      updated: 'Dün 18:40',
      links: ['mimari', 'surum-liste'],
      html: `
        <p>İstemci ile yerel motor arasındaki iletişim <b>küçük, öngörülebilir JSON uçları</b> üzerinden yürütülür.</p>
        <h3>İlkeler</h3>
        <ul>
          <li>Her uç nokta <code>127.0.0.1</code> üzerinde yalnızca yerel dinler.</li>
          <li>Uzun AI yanıtları SSE (Server-Sent Events) ile parça parça akar.</li>
          <li>Hata mesajları kullanıcıya doğrudan çözüm önerisiyle döner.</li>
        </ul>
        <p>Bağlantılar: [[mimari|Mimari-Kararlar]] · [[surum-liste|Surum-Kontrol-Listesi]]</p>
      `,
      scratch: ''
    },
    'surum-liste': {
      id: 'surum-liste',
      title: 'Surum-Kontrol-Listesi.md',
      ws: 'dev',
      tags: ['#release', '#qa'],
      updated: '2 gün önce',
      links: ['mimari', 'api-tasarim'],
      html: `
        <p>Yeni sürüm paketlenmeden önce doğrulanan çekirdek maddeler:</p>
        <ul>
          <li>✅ Tüm 17 tema için kontrast ve okunabilirlik kontrolü</li>
          <li>✅ Sekme grupları ve panel genişliği kalıcılığı</li>
          <li>✅ Sıfır kişisel veri sızıntısı (<code>notes/</code> ve <code>.db</code> dışlanır)</li>
          <li>⏳ Otomatik paketleme ve sürüm notu yayını</li>
        </ul>
        <p>Referans: [[mimari|Mimari-Kararlar]]</p>
      `,
      scratch: ''
    },
    'yerel-ai': {
      id: 'yerel-ai',
      title: 'Yerel-AI-Karsilastirma.md',
      ws: 'research',
      tags: ['#ai', '#ollama', '#arastirma'],
      updated: 'Bugün 09:20',
      links: ['zihin-agaci', 'mimari'],
      html: `
        <p>Bulut modelleri ile yerel (Ollama) modeller arasındaki gecikme, gizlilik ve maliyet dengesi:</p>
        <ul>
          <li><b>Bulut CLI Modelleri:</b> Karmaşık akıl yürütme ve uzun bağlam analizinde yüksek doğruluk.</li>
          <li><b>Yerel Modeller (Ollama):</b> %100 çevrimdışı, sıfır veri paylaşımı, hızlı özetleme ve taslak üretimi.</li>
          <li><b>Hibrit Yaklaşım:</b> Günlük not araması [[zihin-agaci|Zihin-Agaci-Kavramlari]] ile yerel FTS5'te çözülür; modele sadece en alakalı düğümler gider.</li>
        </ul>
        <p>Ayrıca bkz: [[mimari|Mimari-Kararlar]] · [[kitap-ozet|Kitap-Ozeti-Odak]]</p>
      `,
      scratch: ''
    },
    'zihin-agaci': {
      id: 'zihin-agaci',
      title: 'Zihin-Agaci-Kavramlari.md',
      ws: 'research',
      tags: ['#ikinci-beyin', '#graf', '#fts5'],
      updated: 'Dün 16:05',
      links: ['yerel-ai', 'mimari'],
      html: `
        <p>Notlar arasındaki <code>[[wikilink]]</code> bağlantıları, başlıklar ve etiketler otomatik olarak bir <b>düğüm–kenar bilgi grafına</b> dönüşür.</p>
        <h3>Adaptif Hafıza Kapısı</h3>
        <ul>
          <li>Her soruda tüm arşivi göndermek yerine yalnızca skor eşiğini geçen en alakalı düğümler seçilir.</li>
          <li>Kullanıcı ilgisiz bir hafıza çipini <code>×</code> ile kapattığında sistem ağırlıkları kalibre eder.</li>
        </ul>
        <p>Bağlı notlar: [[yerel-ai|Yerel-AI-Karsilastirma]] · [[mimari|Mimari-Kararlar]]</p>
      `,
      scratch: ''
    },
    'kitap-ozet': {
      id: 'kitap-ozet',
      title: 'Kitap-Ozeti-Odak.md',
      ws: 'research',
      tags: ['#okuma', '#verimlilik'],
      updated: '3 gün önce',
      links: ['haftalik-plan'],
      html: `
        <p>Derin çalışma (Deep Work) üzerine temel çıkarımlar:</p>
        <ul>
          <li>Bağlam değiştirme maliyeti her kesintide 15–20 dakikalık odak kaybına yol açar.</li>
          <li>Tek bir çalışma ortamında not, takvim ve asistanı birleştirmek pencere karmaşasını azaltır.</li>
        </ul>
        <p>Uygulama planı: [[haftalik-plan|Haftalik-Odak-Plani]]</p>
      `,
      scratch: ''
    },
    'haftalik-plan': {
      id: 'haftalik-plan',
      title: 'Haftalik-Odak-Plani.md',
      ws: 'personal',
      tags: ['#planlama', '#haftalik'],
      updated: 'Bugün 08:30',
      links: ['hizli-fikirler', 'kitap-ozet'],
      html: `
        <p>Bu haftanın 3 ana önceliği (karmaşayı azaltmak için her gün en fazla 2 derin blok):</p>
        <ul>
          <li><b>Öncelik 1:</b> Mimari taslağı bitir ve [[mimari|Mimari-Kararlar]] belgesini güncelle.</li>
          <li><b>Öncelik 2:</b> [[yerel-ai|Yerel-AI-Karsilastirma]] notundaki özet tabloyu tamamla.</li>
          <li><b>Öncelik 3:</b> Akşamları 40 dakika yürüyüş + ekransız okuma rutini.</li>
        </ul>
        <p>İlgili: [[hizli-fikirler|Hizli-Fikirler]] · [[kitap-ozet|Kitap-Ozeti-Odak]]</p>
      `,
      scratch: ''
    },
    'hizli-fikirler': {
      id: 'hizli-fikirler',
      title: 'Hizli-Fikirler.md',
      ws: 'personal',
      tags: ['#fikirler', '#gelen-kutusu'],
      updated: 'Dün 21:10',
      links: ['haftalik-plan'],
      html: `
        <ul>
          <li>Hafta sonu fotoğraf yürüyüşü rotası çıkar.</li>
          <li>Okuma listesine 2 yeni tasarım &amp; sistem düşüncesi kitabı ekle.</li>
          <li>Aylık abonelikleri gözden geçirip kullanılmayanları kapat.</li>
        </ul>
        <p>Dönüş: [[haftalik-plan|Haftalik-Odak-Plani]]</p>
      `,
      scratch: ''
    },
    'rust-ozet': {
      id: 'rust-ozet',
      title: 'Rust-Ownership-Ozeti.md',
      ws: 'learn',
      tags: ['#rust', '#ogrenme'],
      updated: '2 gün önce',
      links: ['sistem-kartlar', 'mimari'],
      html: `
        <p>Rust bellek güvenliğini çöp toplayıcı (GC) olmadan derleme zamanında garanti eder:</p>
        <ul>
          <li>Her değerin tek bir <b>sahibi (owner)</b> vardır.</li>
          <li>Aynı anda ya <b>birden fazla değişmez referans</b> (<code>&amp;T</code>) ya da <b>tek bir değiştirilebilir referans</b> (<code>&amp;mut T</code>) bulunabilir.</li>
          <li>Sahip kapsam dışına çıktığında bellek deterministik olarak serbest bırakılır.</li>
        </ul>
        <p>Pratik kartlar: [[sistem-kartlar|Sistem-Tasarimi-Kartlari]]</p>
      `,
      scratch: ''
    },
    'sistem-kartlar': {
      id: 'sistem-kartlar',
      title: 'Sistem-Tasarimi-Kartlari.md',
      ws: 'learn',
      tags: ['#sistem-tasarimi', '#kartlar'],
      updated: '4 gün önce',
      links: ['rust-ozet', 'api-tasarim'],
      html: `
        <p>Teknik mülakatlar ve mimari kararlar için kısa özet notları:</p>
        <ul>
          <li><b>CAP Teoremi:</b> Ağ bölünmesi (P) anında Tutarlılık (C) ile Erişilebilirlik (A) arasında seçim yapılır.</li>
          <li><b>Önbellekleme (Caching):</b> Okuma yoğun iş yüklerinde gecikmeyi düşürür; geçersiz kılma stratejisi kritiktir.</li>
        </ul>
        <p>Ayrıca bkz: [[api-tasarim|API-Tasarim-Notlari]]</p>
      `,
      scratch: ''
    }
  };

  const FLASHCARDS = [
    {
      cat: 'Sistem Tasarımı',
      q: 'Yerel-öncelikli (Local-First) yazılım mimarisinin temel avantajı nedir?',
      a: 'Veri kullanıcının cihazında yaşar; ağ gecikmesi olmadan anlık tepki verir, çevrimdışı tam çalışır ve gizlilik tamamen kullanıcı kontrolündedir.'
    },
    {
      cat: 'Bilgi Yönetimi',
      q: 'Zihin Ağacı (Knowledge Graph) + Adaptif Kapı neden tüm notları AI’a göndermekten iyidir?',
      a: 'Yalnızca skor eşiğini geçen alakalı düğümleri göndererek token maliyetini %70+ düşürür, gürültüyü azaltır ve yanıt isabetini artırır.'
    },
    {
      cat: 'Yazılım Mimarisi',
      q: 'CAP Teoremi’nde ağ bölünmesi (Partition) oluştuğunda hangi iki özellik arasında ödünleşim yapılır?',
      a: 'Tutarlılık (Consistency) ile Erişilebilirlik (Availability) arasında seçim yapılır (CP veya AP).'
    },
    {
      cat: 'Öğrenme Bilimi',
      q: 'Aralıklı Tekrar (Spaced Repetition) neden tek seferlik uzun ezberden daha kalıcıdır?',
      a: 'Bilgiyi tam unutulmak üzereyken geri çağırmak sinaptik bağlantıları güçlendirir ve uzun süreli belleğe aktarımı hızlandırır.'
    }
  ];

  const STUDY_SOURCES = [
    { icon: '📄', title: 'Local-First Software (Makale Özeti)', meta: 'Araştırma · 6 kavram çıkarıldı' },
    { icon: '📘', title: 'Designing Data-Intensive Apps — Bölüm 5', meta: 'Teknik Kitap · 12 kart hazır' },
    { icon: '🧠', title: 'Zihin Ağacı & FTS5 İndeksleme Notu', meta: 'Kasa Kaynağı · Güncel' }
  ];

  const DEFAULT_EVENTS = [
    { day: 0, time: '09:30', title: 'Derin Çalışma: Mimari Tasarım', tone: '' },
    { day: 0, time: '14:00', title: 'Makale & Literatür Okuması', tone: 'blue' },
    { day: 1, time: '10:00', title: 'API İnceleme & Dokümantasyon', tone: '' },
    { day: 1, time: '17:30', title: 'Yürüyüş & Ekransız Mola', tone: 'ok' },
    { day: 2, time: '09:00', title: 'Haftalık Odak Gözden Geçirme', tone: '' },
    { day: 2, time: '15:00', title: 'AgyStudy: Sistem Tasarımı Kartları', tone: 'blue' },
    { day: 3, time: '11:00', title: 'Yerel AI Benchmark Testleri', tone: 'blue' },
    { day: 4, time: '10:30', title: 'Sürüm Kontrol & Kapanış', tone: 'ok' },
  ];

  const DAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum'];

  const state = {
    theme: 'obsidian',
    scale: 1,
    workspace: 'all',
    mode: 'write', // write | study | plan | ai | quad
    leftOpen: true,
    rightOpen: true,
    zen: false,
    rightTab: 'ai', // ai | props | graph | studio
    tabs: [
      { id: 't-mimari', type: 'note', noteId: 'mimari', title: 'Mimari-Kararlar.md', ws: 'dev' },
      { id: 't-yerel',  type: 'note', noteId: 'yerel-ai', title: 'Yerel-AI-Karsilastirma.md', ws: 'research' },
      { id: 't-plan',   type: 'note', noteId: 'haftalik-plan', title: 'Haftalik-Odak-Plani.md', ws: 'personal' },
      { id: 't-ai',     type: 'ai',   title: 'AgyAI · Asistan', ws: 'all' },
    ],
    activeTabId: 't-mimari',
    collapsedGroups: {},
    cardIdx: 0,
    cardFlipped: false,
    pomoSec: 25 * 60,
    pomoRunning: false,
    pomoTimer: null,
    events: DEFAULT_EVENTS.map(e => ({ ...e })),
    permMode: 'smart', // approve | smart | auto
    messages: [
      {
        role: 'user',
        text: 'Notlarımdaki yerel-öncelikli mimari kararlarla yerel AI yaklaşımını 3 maddede özetler misin?'
      },
      {
        role: 'bot',
        text: 'Elbette! İlgili düğümleri Zihin Ağacı’ndan çekerek özetledim:\n• Veri mülkiyeti: Notlar düz Markdown, indeks SQLite FTS5’te tamamen yerel tutulur.\n• Hibrit AI: Günlük arama yerel graf üzerinden çözülür; karmaşık analizde bulut veya Ollama seçilebilir.\n• Token koruması: Adaptif kapı sayesinde modele yalnızca en yüksek skorlu düğümler aktarılır.',
        chips: ['Mimari-Kararlar', 'Yerel-AI-Karsilastirma', 'Zihin-Agaci-Kavramlari'],
        meta: '🧠 ~135 tok · 4 ms'
      }
    ]
  };

  // URL ?theme=... desteği
  const urlTheme = new URLSearchParams(location.search).get('theme');
  if (urlTheme && THEMES.some(t => t.id === urlTheme)) {
    state.theme = urlTheme;
  }

  const $ = id => document.getElementById(id);

  function applyTheme(id) {
    const t = THEMES.find(x => x.id === id) || THEMES[0];
    state.theme = t.id;
    document.body.setAttribute('data-theme', t.id);
    $('themePill').innerHTML = `<span class="swatch"></span><span>${t.name}</span>`;
    $('stTheme').textContent = `Tema: ${t.name}`;
    renderThemePop();
  }

  function applyScale(val) {
    state.scale = val;
    document.documentElement.style.setProperty('--scale', String(val));
    renderFontPop();
  }

  function syncLayout() {
    const app = $('app');
    app.classList.toggle('no-left', !state.leftOpen);
    app.classList.toggle('no-right', !state.rightOpen);
    app.classList.toggle('zen', state.zen);
    $('leftTog').classList.toggle('on', state.leftOpen);
    $('rightTog').classList.toggle('on', state.rightOpen);
    $('zenBtn').classList.toggle('on', state.zen);
    $('zenExitBtn').hidden = !state.zen;
    $('quadPill').classList.toggle('on', state.mode === 'quad');

    document.querySelectorAll('.rail .rbtn[data-mode]').forEach(btn => {
      btn.classList.toggle('on', btn.dataset.mode === state.mode);
    });
  }

  function getActiveTab() {
    return state.tabs.find(t => t.id === state.activeTabId) || state.tabs[0];
  }

  function openNoteTab(noteId) {
    const note = NOTES[noteId];
    if (!note) return;
    const existing = state.tabs.find(t => t.type === 'note' && t.noteId === noteId);
    if (existing) {
      state.activeTabId = existing.id;
    } else {
      const id = 't-' + noteId + '-' + Math.random().toString(36).slice(2, 5);
      state.tabs.push({ id, type: 'note', noteId, title: note.title, ws: note.ws });
      state.activeTabId = id;
    }
    state.mode = 'write';
    renderAll();
  }

  function openModeTab(mode) {
    if (mode === 'quad') {
      state.mode = state.mode === 'quad' ? 'write' : 'quad';
      renderAll();
      return;
    }
    if (mode === 'write') {
      const noteTab = state.tabs.find(t => t.type === 'note');
      if (noteTab) state.activeTabId = noteTab.id;
      else openNoteTab('mimari');
      state.mode = 'write';
      renderAll();
      return;
    }
    const labels = { study: 'AgyStudy · Atölye', plan: 'AgyCal · Planlayıcı', ai: 'AgyAI · Asistan' };
    const existing = state.tabs.find(t => t.type === mode);
    if (existing) {
      state.activeTabId = existing.id;
    } else {
      const id = 't-' + mode;
      state.tabs.push({ id, type: mode, title: labels[mode], ws: 'all' });
      state.activeTabId = id;
    }
    state.mode = mode;
    renderAll();
  }

  function closeTab(id, ev) {
    ev.stopPropagation();
    if (state.tabs.length <= 1) return;
    const idx = state.tabs.findIndex(t => t.id === id);
    state.tabs.splice(idx, 1);
    if (state.activeTabId === id) {
      const next = state.tabs[Math.max(0, idx - 1)];
      state.activeTabId = next.id;
      state.mode = next.type === 'note' ? 'write' : next.type;
    }
    renderAll();
  }

  function renderTabs() {
    const el = $('tabs');
    el.innerHTML = state.tabs.map(t => {
      const color = (WORKSPACES[t.ws] || WORKSPACES.all).color;
      const on = state.mode !== 'quad' && t.id === state.activeTabId ? 'on' : '';
      return `
        <div class="tab ${on}" role="tab" data-tab-id="${t.id}" title="${t.title}">
          <span class="tab-badge" style="background:${color}"></span>
          <span class="tab-lbl">${t.title}</span>
          <button type="button" class="tab-x" data-close-id="${t.id}" aria-label="Sekmeyi kapat">✕</button>
        </div>
      `;
    }).join('');

    el.querySelectorAll('.tab').forEach(node => {
      node.addEventListener('click', () => {
        const tab = state.tabs.find(t => t.id === node.dataset.tabId);
        if (!tab) return;
        state.activeTabId = tab.id;
        state.mode = tab.type === 'note' ? 'write' : tab.type;
        renderAll();
      });
    });
    el.querySelectorAll('.tab-x').forEach(btn => {
      btn.addEventListener('click', ev => closeTab(btn.dataset.closeId, ev));
    });
  }

  function renderLeft() {
    const body = $('leftBody');
    const wsKeys = state.workspace === 'all' ? ['dev', 'research', 'personal', 'learn'] : [state.workspace];
    const activeTab = getActiveTab();
    const activeNoteId = activeTab && activeTab.type === 'note' ? activeTab.noteId : null;

    let html = wsKeys.map(ws => {
      const notes = Object.values(NOTES).filter(n => n.ws === ws);
      const collapsed = !!state.collapsedGroups[ws];
      return `
        <div class="tree-grp">
          <div class="tree-hd" data-grp="${ws}">
            <span>${WORKSPACES[ws].label}</span>
            <span>${collapsed ? '▸' : '▾'}</span>
          </div>
          ${collapsed ? '' : `<div class="tree-items">
            ${notes.map(n => `
              <button type="button" class="tree-item ${n.id === activeNoteId && state.mode === 'write' ? 'on' : ''}" data-note="${n.id}">
                <span class="tree-ic">📄</span>
                <span class="tree-name">${n.title}</span>
              </button>
            `).join('')}
          </div>`}
        </div>
      `;
    }).join('');

    html += `
      <div class="tree-grp">
        <div class="tree-hd" data-grp="modes">
          <span>Hızlı Pencereler</span>
          <span>▾</span>
        </div>
        <div class="tree-items">
          <button type="button" class="tree-item ${state.mode === 'study' ? 'on' : ''}" data-open-mode="study"><span class="tree-ic">📖</span><span class="tree-name">AgyStudy · Atölye</span></button>
          <button type="button" class="tree-item ${state.mode === 'plan' ? 'on' : ''}" data-open-mode="plan"><span class="tree-ic">📅</span><span class="tree-name">AgyCal · Planlayıcı</span></button>
          <button type="button" class="tree-item ${state.mode === 'ai' ? 'on' : ''}" data-open-mode="ai"><span class="tree-ic">◆</span><span class="tree-name">AgyAI · İstasyon</span></button>
          <button type="button" class="tree-item ${state.mode === 'quad' ? 'on' : ''}" data-open-mode="quad"><span class="tree-ic">⊞</span><span class="tree-name">4 Pencere (2×2)</span></button>
        </div>
      </div>
    `;

    body.innerHTML = html;
    $('stWorkspace').textContent = `Alan: ${WORKSPACES[state.workspace].label}`;

    body.querySelectorAll('.tree-hd[data-grp]').forEach(h => {
      h.addEventListener('click', () => {
        const g = h.dataset.grp;
        if (g === 'modes') return;
        state.collapsedGroups[g] = !state.collapsedGroups[g];
        renderLeft();
      });
    });
    body.querySelectorAll('.tree-item[data-note]').forEach(b => {
      b.addEventListener('click', () => openNoteTab(b.dataset.note));
    });
    body.querySelectorAll('.tree-item[data-open-mode]').forEach(b => {
      b.addEventListener('click', () => openModeTab(b.dataset.openMode));
    });
  }

  function formatWikiLinks(html) {
    return html.replace(/\[\[([a-z0-9-]+)\|([^\]]+)\]\]/g, (_, id, label) =>
      `<button type="button" class="wikilink" data-wiki="${id}">[[${label}]]</button>`
    );
  }

  function renderNoteView(noteId) {
    const note = NOTES[noteId] || NOTES['mimari'];
    const ws = WORKSPACES[note.ws];
    return `
      <article class="note-wrap">
        <div class="note-meta">
          <span class="pill accent">${ws.label}</span>
          ${note.tags.map(t => `<span class="pill">${t}</span>`).join('')}
          <span class="pill">Son düzenleme: ${note.updated}</span>
        </div>
        <h1 class="note-title">${note.title.replace('.md', '')}</h1>
        <div class="note-body">${formatWikiLinks(note.html)}</div>
        <div class="scratch">
          <label for="scratchIn">Canlı Deneme Alanı (yazdıkların bu oturumda sekme geçişlerinde korunur):</label>
          <textarea id="scratchIn" placeholder="Buraya bir not veya görev yazıp başka sekmeye geçebilirsin...">${note.scratch || ''}</textarea>
        </div>
      </article>
    `;
  }

  function formatTime(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function renderStudyView() {
    const fc = FLASHCARDS[state.cardIdx];
    return `
      <section class="view-pad">
        <div class="view-head">
          <div>
            <h2>AgyStudy — Derin Öğrenme &amp; Bilgi Atölyesi</h2>
            <p>Teknik makale, kitap özeti, etkileşimli kavram kartları ve Pomodoro odak sayacı tek pencerede.</p>
          </div>
          <span class="pill accent">Kart ${state.cardIdx + 1} / ${FLASHCARDS.length}</span>
        </div>

        <div class="study-grid">
          <div class="flashcard" id="flashcardBox" title="Cevabı görmek için tıkla">
            <div class="fc-tag">${fc.cat} · ${state.cardFlipped ? 'Yanıt' : 'Soru'}</div>
            <div class="fc-text">${state.cardFlipped ? fc.a : fc.q}</div>
            <div class="fc-hint">
              <span>${state.cardFlipped ? 'Tekrar soruya dönmek için tıkla' : 'Çevirmek için karta tıkla'}</span>
              <span class="btn-row">
                <button type="button" class="btn" id="fcPrev">← Önceki</button>
                <button type="button" class="btn" id="fcNext">Sonraki →</button>
              </span>
            </div>
          </div>

          <div class="pomo-box">
            <span class="pill">Odak Zamanlayıcısı</span>
            <div class="pomo-time" id="pomoTime">${formatTime(state.pomoSec)}</div>
            <div class="btn-row">
              <button type="button" class="btn pri" id="pomoToggle">${state.pomoRunning ? 'Duraklat' : 'Başlat'}</button>
              <button type="button" class="btn" id="pomoReset">Sıfırla</button>
            </div>
          </div>
        </div>

        <div class="src-list">
          ${STUDY_SOURCES.map(s => `
            <div class="card">
              <h4>${s.icon} ${s.title}</h4>
              <p>${s.meta}</p>
            </div>
          `).join('')}
        </div>
      </section>
    `;
  }

  function renderCalView() {
    return `
      <section class="view-pad">
        <div class="view-head">
          <div>
            <h2>AgyCal — Haftalık Odak &amp; Zaman Blokları</h2>
            <p>Yazılım, araştırma, kişisel rutinler ve öğrenme bloklarını tek takvimde dengele.</p>
          </div>
          <span class="pill accent">Bu Hafta · ${state.events.length} Blok</span>
        </div>

        <div class="cal-grid">
          ${DAYS.map((d, idx) => {
            const evs = state.events.filter(e => e.day === idx);
            return `
              <div class="cal-col">
                <div class="cal-day ${idx === 2 ? 'today' : ''}">
                  <span>${d}</span>
                  <span>${idx === 2 ? 'Bugün' : (idx + 12) + ' Ara'}</span>
                </div>
                ${evs.map(e => `
                  <div class="cal-ev ${e.tone}">
                    <small>${e.time}</small>
                    <div>${e.title}</div>
                  </div>
                `).join('')}
              </div>
            `;
          }).join('')}
        </div>

        <form class="cal-add" id="calAddForm">
          <select id="calDaySel">
            ${DAYS.map((d, i) => `<option value="${i}" ${i === 2 ? 'selected' : ''}>${d}</option>`).join('')}
          </select>
          <input id="calTimeIn" type="text" value="16:00" style="width:76px" aria-label="Saat">
          <input id="calTitleIn" type="text" placeholder="Yeni demo bloğu ekle (ör. Tasarım İnceleme)..." style="flex:1;min-width:200px">
          <button type="submit" class="btn pri">＋ Blok Ekle</button>
        </form>
      </section>
    `;
  }

  function renderAiView() {
    const perms = [
      { id: 'approve', label: '🟢 Onaylı' },
      { id: 'smart',   label: '🟡 Akıllı' },
      { id: 'auto',    label: '🔴 Tam Otomatik' },
    ];
    return `
      <section class="ai-wrap">
        <div class="ai-top">
          <div>
            <b>◆ AgyAI İstasyonu</b>
            <span class="pill" style="margin-left:6px">Yerel Zihin Ağacı Bağlı</span>
          </div>
          <div class="perm-group" role="group" aria-label="AI İzin Modu">
            ${perms.map(p => `<button type="button" class="perm-btn ${state.permMode === p.id ? 'on' : ''}" data-perm="${p.id}">${p.label}</button>`).join('')}
          </div>
        </div>

        <div class="ai-msgs" id="aiMsgs">
          ${state.messages.map((m, i) => `
            <div class="msg ${m.role}">
              <div style="white-space:pre-line">${m.text}</div>
              ${m.chips && m.chips.length ? `
                <div class="mem-chips">
                  <span class="mem-chip">${m.meta}</span>
                  ${m.chips.map(c => `<span class="mem-chip">${c} <button type="button" data-drop-chip="${i}:${c}" title="Bu bağlamı hariç tut">×</button></span>`).join('')}
                </div>
              ` : ''}
            </div>
          `).join('')}
        </div>

        <div class="ai-prompts">
          <button type="button" class="prompt-chip" data-prompt="Haftalık odak planımı önceliklendir">Haftalık planı önceliklendir</button>
          <button type="button" class="prompt-chip" data-prompt="Yerel AI ile bulut AI farkını tablo yap">Yerel vs Bulut AI</button>
          <button type="button" class="prompt-chip" data-prompt="Rust ownership kuralını tek paragrafta anlat">Rust ownership özeti</button>
        </div>

        <form class="ai-form" id="aiForm">
          <input id="aiInput" type="text" placeholder="Demo asistana bir soru sor (Enter ile gönder)...">
          <button type="submit" class="btn pri">Gönder</button>
        </form>
      </section>
    `;
  }

  function renderQuadView() {
    const fc = FLASHCARDS[state.cardIdx];
    const todayEvs = state.events.filter(e => e.day <= 2).slice(0, 4);
    const lastBot = [...state.messages].reverse().find(m => m.role === 'bot');
    return `
      <section class="quad-grid">
        <div class="qpane">
          <div class="qhead">
            <span>✎ AgyNote · Mimari-Kararlar.md</span>
            <button type="button" data-focus-mode="write">Büyüt ⤢</button>
          </div>
          <div class="qbody">
            <div class="note-meta"><span class="pill accent">🚀 Yazılım &amp; Ürün</span><span class="pill">#yerel-oncelikli</span></div>
            <p style="margin:6px 0">Notlar düz Markdown, indeks SQLite + FTS5 tabanlı yerel bilgi grafında tutulur.</p>
            <p style="margin:6px 0;color:var(--mut)">Bağlantılar: [[Yerel-AI-Karsilastirma]] · [[Zihin-Agaci-Kavramlari]]</p>
          </div>
        </div>

        <div class="qpane">
          <div class="qhead">
            <span>📖 AgyStudy · Kavram Kartı &amp; Odak</span>
            <button type="button" data-focus-mode="study">Büyüt ⤢</button>
          </div>
          <div class="qbody">
            <div class="fc-tag">${fc.cat}</div>
            <p style="font-weight:600;margin:6px 0">${fc.q}</p>
            <p style="color:var(--mut);margin:6px 0">⏱ Pomodoro: <b>${formatTime(state.pomoSec)}</b> · 3 kaynak aktif</p>
          </div>
        </div>

        <div class="qpane">
          <div class="qhead">
            <span>📅 AgyCal · Yaklaşan Bloklar</span>
            <button type="button" data-focus-mode="plan">Büyüt ⤢</button>
          </div>
          <div class="qbody" style="display:flex;flex-direction:column;gap:6px">
            ${todayEvs.map(e => `
              <div class="cal-ev ${e.tone}">
                <small>${DAYS[e.day]} · ${e.time}</small>
                <div>${e.title}</div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="qpane">
          <div class="qhead">
            <span>◆ AgyAI · Zihin Ağacı Asistanı</span>
            <button type="button" data-focus-mode="ai">Büyüt ⤢</button>
          </div>
          <div class="qbody">
            <div style="white-space:pre-line">${lastBot ? lastBot.text : ''}</div>
            <div class="mem-chips"><span class="mem-chip">🧠 ~135 tok · 4 ms</span><span class="mem-chip">Mimari-Kararlar</span></div>
          </div>
        </div>
      </section>
    `;
  }

  function generateMockReply(prompt) {
    const p = prompt.toLowerCase();
    if (p.includes('plan') || p.includes('hafta')) {
      return {
        text: 'Haftalık odak planın için önerilen sıra:\n1. Sabah bloğu (09:30): Mimari-Kararlar.md taslağını kapat.\n2. Öğleden sonra (14:00): Yerel-AI-Karsilastirma tablosunu tamamla.\n3. Akşam (17:30): Ekransız yürüyüş ile zihni dinlendir.',
        chips: ['Haftalik-Odak-Plani', 'Mimari-Kararlar'],
        meta: '🧠 ~112 tok · 3 ms'
      };
    }
    if (p.includes('rust') || p.includes('ownership')) {
      return {
        text: 'Rust Ownership özeti: Her değerin tek bir sahibi vardır; aynı anda ya birden çok immutable (&T) ya da tek bir mutable (&mut T) referans alınabilir. Kapsam bitince bellek GC olmadan otomatik temizlenir.',
        chips: ['Rust-Ownership-Ozeti', 'Sistem-Tasarimi-Kartlari'],
        meta: '🧠 ~94 tok · 2 ms'
      };
    }
    if (p.includes('yerel') || p.includes('bulut') || p.includes('ollama')) {
      return {
        text: 'Kısa karşılaştırma:\n• Yerel (Ollama): %100 çevrimdışı, maksimum gizlilik, hızlı taslak ve özetleme.\n• Bulut (agy CLI): Derin akıl yürütme ve çok dosyalı mimari analiz.\n• AgyDesk hibrit yapısı ikisi arasında tek tıkla geçiş sağlar.',
        chips: ['Yerel-AI-Karsilastirma', 'Zihin-Agaci-Kavramlari'],
        meta: '🧠 ~128 tok · 4 ms'
      };
    }
    return {
      text: `"${prompt}" için yerel Zihin Ağacı tarandı (Demo simülasyonu).\nAgyDesk masaüstü sürümünde bu soru gerçek agy CLI veya yerel Ollama modelinle yanıtlanır ve ilgili not düğümlerin otomatik bağlam olarak eklenir.`,
      chips: ['Mimari-Kararlar', 'Zihin-Agaci-Kavramlari'],
      meta: '🧠 ~88 tok · 3 ms'
    };
  }

  function renderMain() {
    const stage = $('mainStage');
    const tab = getActiveTab();
    if (state.mode === 'quad') {
      stage.innerHTML = renderQuadView();
      stage.querySelectorAll('[data-focus-mode]').forEach(btn => {
        btn.addEventListener('click', () => openModeTab(btn.dataset.focusMode));
      });
      return;
    }

    if (state.mode === 'write') {
      const noteId = tab && tab.noteId ? tab.noteId : 'mimari';
      stage.innerHTML = renderNoteView(noteId);
      stage.querySelectorAll('[data-wiki]').forEach(btn => {
        btn.addEventListener('click', () => openNoteTab(btn.dataset.wiki));
      });
      const scratch = $('scratchIn');
      if (scratch) {
        scratch.addEventListener('input', () => {
          NOTES[noteId].scratch = scratch.value;
        });
      }
      return;
    }

    if (state.mode === 'study') {
      stage.innerHTML = renderStudyView();
      $('flashcardBox').addEventListener('click', ev => {
        if (ev.target.closest('button')) return;
        state.cardFlipped = !state.cardFlipped;
        renderMain();
      });
      $('fcPrev').addEventListener('click', () => {
        state.cardIdx = (state.cardIdx - 1 + FLASHCARDS.length) % FLASHCARDS.length;
        state.cardFlipped = false;
        renderMain();
      });
      $('fcNext').addEventListener('click', () => {
        state.cardIdx = (state.cardIdx + 1) % FLASHCARDS.length;
        state.cardFlipped = false;
        renderMain();
      });
      $('pomoToggle').addEventListener('click', togglePomo);
      $('pomoReset').addEventListener('click', () => {
        stopPomo();
        state.pomoSec = 25 * 60;
        renderMain();
      });
      return;
    }

    if (state.mode === 'plan') {
      stage.innerHTML = renderCalView();
      $('calAddForm').addEventListener('submit', ev => {
        ev.preventDefault();
        const title = $('calTitleIn').value.trim();
        if (!title) return;
        state.events.push({
          day: Number($('calDaySel').value),
          time: $('calTimeIn').value.trim() || '16:00',
          title,
          tone: 'blue'
        });
        renderMain();
      });
      return;
    }

    if (state.mode === 'ai') {
      stage.innerHTML = renderAiView();
      stage.querySelectorAll('[data-perm]').forEach(b => {
        b.addEventListener('click', () => {
          state.permMode = b.dataset.perm;
          renderMain();
        });
      });
      stage.querySelectorAll('[data-drop-chip]').forEach(b => {
        b.addEventListener('click', () => {
          const [idxStr, chip] = b.dataset.dropChip.split(':');
          const msg = state.messages[Number(idxStr)];
          if (msg && msg.chips) msg.chips = msg.chips.filter(c => c !== chip);
          renderMain();
        });
      });
      stage.querySelectorAll('[data-prompt]').forEach(b => {
        b.addEventListener('click', () => sendAiMessage(b.dataset.prompt));
      });
      $('aiForm').addEventListener('submit', ev => {
        ev.preventDefault();
        const text = $('aiInput').value.trim();
        if (!text) return;
        sendAiMessage(text);
      });
      const msgs = $('aiMsgs');
      if (msgs) msgs.scrollTop = msgs.scrollHeight;
    }
  }

  function sendAiMessage(text) {
    state.messages.push({ role: 'user', text });
    const reply = generateMockReply(text);
    state.messages.push({ role: 'bot', ...reply });
    renderMain();
  }

  function togglePomo() {
    if (state.pomoRunning) {
      stopPomo();
      renderMain();
      return;
    }
    state.pomoRunning = true;
    state.pomoTimer = setInterval(() => {
      if (state.pomoSec > 0) state.pomoSec -= 1;
      else stopPomo();
      const el = $('pomoTime');
      if (el) el.textContent = formatTime(state.pomoSec);
    }, 1000);
    renderMain();
  }

  function stopPomo() {
    state.pomoRunning = false;
    if (state.pomoTimer) {
      clearInterval(state.pomoTimer);
      state.pomoTimer = null;
    }
  }

  function renderRight() {
    document.querySelectorAll('#rtabs .rt').forEach(b => {
      b.classList.toggle('on', b.dataset.rt === state.rightTab);
    });
    const body = $('rbody');
    const tab = getActiveTab();
    const note = tab && tab.noteId ? NOTES[tab.noteId] : NOTES['mimari'];

    if (state.rightTab === 'ai') {
      body.innerHTML = `
        <div class="card">
          <h4>◆ Hızlı AI Bağlamı</h4>
          <p>Aktif görünüm: <b>${state.mode === 'quad' ? '4 Pencere (2×2)' : tab.title}</b></p>
        </div>
        <div class="card">
          <h4>Önerilen Eylemler</h4>
          <div class="btn-row" style="margin-top:6px">
            <button type="button" class="btn" id="rActSum">3 Maddede Özetle</button>
            <button type="button" class="btn" id="rActPlan">Haftaya Planla</button>
          </div>
        </div>
        <div class="card">
          <h4>Yerel Motor Durumu</h4>
          <div class="kv"><span>Sağlayıcı</span><b>Demo Simülasyonu</b></div>
          <div class="kv"><span>Hafıza Grafı</span><b>10 düğüm · 18 bağ</b></div>
          <div class="kv"><span>İzin Modu</span><b>${state.permMode === 'approve' ? '🟢 Onaylı' : state.permMode === 'auto' ? '🔴 Tam Otomatik' : '🟡 Akıllı'}</b></div>
        </div>
      `;
      $('rActSum').addEventListener('click', () => {
        openModeTab('ai');
        sendAiMessage(`${note.title} belgesini özetle`);
      });
      $('rActPlan').addEventListener('click', () => openModeTab('plan'));
      return;
    }

    if (state.rightTab === 'props') {
      body.innerHTML = `
        <div class="card">
          <h4>Belge Özellikleri</h4>
          <div class="kv"><span>Dosya</span><b>${note.title}</b></div>
          <div class="kv"><span>Çalışma Alanı</span><b>${WORKSPACES[note.ws].label}</b></div>
          <div class="kv"><span>Güncelleme</span><b>${note.updated}</b></div>
          <div class="kv"><span>Bağlantı Sayısı</span><b>${note.links.length} wikilink</b></div>
        </div>
        <div class="card">
          <h4>Etiketler</h4>
          <div class="note-meta" style="margin:6px 0 0">${note.tags.map(t => `<span class="pill">${t}</span>`).join('')}</div>
        </div>
      `;
      return;
    }

    if (state.rightTab === 'graph') {
      body.innerHTML = `
        <div class="card">
          <h4>🧠 Zihin Ağacı Komşuları</h4>
          <p style="margin-bottom:8px"><b>${note.title}</b> belgesine doğrudan bağlı düğümler:</p>
          <div class="btn-row">
            ${note.links.map(id => `<button type="button" class="btn" data-graph-note="${id}">↗ ${NOTES[id].title}</button>`).join('')}
          </div>
        </div>
        <div class="card">
          <h4>Adaptif Token Koruması</h4>
          <div class="kv"><span>Aktif Kapı</span><b>Açık (FTS5 + Graf)</b></div>
          <div class="kv"><span>Tasarruf</span><b>~74% daha az token</b></div>
        </div>
      `;
      body.querySelectorAll('[data-graph-note]').forEach(b => {
        b.addEventListener('click', () => openNoteTab(b.dataset.graphNote));
      });
      return;
    }

    body.innerHTML = `
      <div class="card">
        <h4>🎛 Studio &amp; Hızlı Araçlar</h4>
        <p>Tek tıkla pencereler arası geçiş veya 4 pencereli genel bakış açabilirsin.</p>
        <div class="btn-row" style="margin-top:8px">
          <button type="button" class="btn pri" id="rQuadBtn">⊞ 4 Pencere</button>
          <button type="button" class="btn" id="rStudyBtn">📖 Kartlar</button>
        </div>
      </div>
      <div class="card">
        <h4>Masaüstü Sürümü</h4>
        <p>Gerçek <code>AgyDesk.exe</code> (Rust + WebView2), çevrimdışı SQLite hafıza ve <code>agy</code> / Ollama entegrasyonuyla Windows’ta çalışır.</p>
        <div style="margin-top:8px"><a href="https://github.com/Cavvit/agydesk/releases/latest" target="_blank" rel="noopener">Son Sürümü İndir →</a></div>
      </div>
    `;
    $('rQuadBtn').addEventListener('click', () => openModeTab('quad'));
    $('rStudyBtn').addEventListener('click', () => openModeTab('study'));
  }

  function renderThemePop() {
    const pop = $('themePop');
    const dark = THEMES.filter(t => t.cat === 'Koyu');
    const light = THEMES.filter(t => t.cat === 'Açık');
    const card = t => `
      <button type="button" class="tcard ${state.theme === t.id ? 'on' : ''}" data-set-theme="${t.id}">
        <span class="tdots"><i style="background:${t.bg}"></i><i style="background:${t.cu}"></i></span>
        <span>${t.name}</span>
      </button>
    `;
    pop.innerHTML = `
      <div class="pop-title">Koyu Temalar (${dark.length})</div>
      <div class="theme-grid" style="margin-bottom:10px">${dark.map(card).join('')}</div>
      <div class="pop-title">Açık &amp; E-Ink Temalar (${light.length})</div>
      <div class="theme-grid">${light.map(card).join('')}</div>
    `;
    pop.querySelectorAll('[data-set-theme]').forEach(b => {
      b.addEventListener('click', () => applyTheme(b.dataset.setTheme));
    });
  }

  function renderFontPop() {
    const pop = $('fontPop');
    const scales = [0.9, 1, 1.1, 1.2];
    pop.innerHTML = `
      <div class="pop-title">AgyType · Yazı Ölçeği</div>
      <div class="btn-row">
        ${scales.map(s => `<button type="button" class="btn ${state.scale === s ? 'pri' : ''}" data-scale="${s}">%${Math.round(s * 100)}</button>`).join('')}
      </div>
    `;
    pop.querySelectorAll('[data-scale]').forEach(b => {
      b.addEventListener('click', () => applyScale(Number(b.dataset.scale)));
    });
  }

  function renderNewTabPop() {
    const pop = $('newTabPop');
    pop.innerHTML = `
      <div class="pop-title">Yeni Sekme Aç</div>
      <button type="button" class="nt-item" data-nt-note="api-tasarim">🚀 API-Tasarim-Notlari.md</button>
      <button type="button" class="nt-item" data-nt-note="zihin-agaci">🔬 Zihin-Agaci-Kavramlari.md</button>
      <button type="button" class="nt-item" data-nt-note="rust-ozet">📚 Rust-Ownership-Ozeti.md</button>
      <button type="button" class="nt-item" data-nt-mode="study">📖 AgyStudy · Atölye</button>
      <button type="button" class="nt-item" data-nt-mode="plan">📅 AgyCal · Planlayıcı</button>
      <button type="button" class="nt-item" data-nt-mode="ai">◆ AgyAI · İstasyon</button>
    `;
    pop.querySelectorAll('[data-nt-note]').forEach(b => {
      b.addEventListener('click', () => { closeAllPops(); openNoteTab(b.dataset.ntNote); });
    });
    pop.querySelectorAll('[data-nt-mode]').forEach(b => {
      b.addEventListener('click', () => { closeAllPops(); openModeTab(b.dataset.ntMode); });
    });
  }

  function closeAllPops() {
    $('themePop').hidden = true;
    $('fontPop').hidden = true;
    $('newTabPop').hidden = true;
  }

  function togglePop(id, ev) {
    ev.stopPropagation();
    const target = $(id);
    const wasHidden = target.hidden;
    closeAllPops();
    target.hidden = !wasHidden;
  }

  function initResizers() {
    const bind = (resEl, cssVar, isRight, defVal) => {
      resEl.addEventListener('dblclick', () => {
        document.documentElement.style.setProperty(cssVar, defVal + 'px');
      });
      resEl.addEventListener('mousedown', ev => {
        ev.preventDefault();
        const startX = ev.clientX;
        const startW = parseInt(getComputedStyle(document.documentElement).getPropertyValue(cssVar), 10) || defVal;
        const onMove = e => {
          const dx = e.clientX - startX;
          const next = Math.max(190, Math.min(440, isRight ? startW - dx : startW + dx));
          document.documentElement.style.setProperty(cssVar, next + 'px');
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    };
    bind($('resLeft'), '--left', false, 252);
    bind($('resRight'), '--right', true, 328);
  }

  function tickClock() {
    const d = new Date();
    $('appClock').textContent = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  }

  function renderAll() {
    syncLayout();
    renderTabs();
    renderLeft();
    renderMain();
    renderRight();
  }

  function bindEvents() {
    document.querySelectorAll('.rail .rbtn[data-mode]').forEach(btn => {
      btn.addEventListener('click', () => openModeTab(btn.dataset.mode));
    });
    $('logoBtn').addEventListener('click', () => openModeTab('quad'));
    $('quadPill').addEventListener('click', () => openModeTab('quad'));

    $('leftTog').addEventListener('click', () => { state.leftOpen = !state.leftOpen; syncLayout(); });
    $('rightTog').addEventListener('click', () => { state.rightOpen = !state.rightOpen; syncLayout(); });
    $('zenBtn').addEventListener('click', () => { state.zen = !state.zen; syncLayout(); });
    $('zenExitBtn').addEventListener('click', () => { state.zen = false; syncLayout(); });

    $('spaceSelect').addEventListener('change', e => {
      state.workspace = e.target.value;
      renderLeft();
    });

    document.querySelectorAll('#rtabs .rt').forEach(b => {
      b.addEventListener('click', () => {
        state.rightTab = b.dataset.rt;
        renderRight();
      });
    });

    $('themeBtn').addEventListener('click', ev => togglePop('themePop', ev));
    $('themePill').addEventListener('click', ev => togglePop('themePop', ev));
    $('fontBtn').addEventListener('click', ev => togglePop('fontPop', ev));
    $('addTabBtn').addEventListener('click', ev => togglePop('newTabPop', ev));

    document.addEventListener('click', ev => {
      if (!ev.target.closest('.pop')) closeAllPops();
    });

    document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') {
        closeAllPops();
        if (state.zen) { state.zen = false; syncLayout(); }
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'b') {
        ev.preventDefault();
        state.leftOpen = !state.leftOpen;
        syncLayout();
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'j') {
        ev.preventDefault();
        state.rightOpen = !state.rightOpen;
        syncLayout();
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key === '.') {
        ev.preventDefault();
        state.zen = !state.zen;
        syncLayout();
      }
    });
  }

  // Başlat
  renderThemePop();
  renderFontPop();
  renderNewTabPop();
  applyTheme(state.theme);
  bindEvents();
  initResizers();
  tickClock();
  setInterval(tickClock, 15000);
  renderAll();
})();
