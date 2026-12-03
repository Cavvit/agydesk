# AgyDesk — Yerel-Öncelikli AI Çalışma İstasyonu

**AgyDesk**, notlarını, çalışma sekmelerini ve yapay zeka asistanını tek bir hızlı masaüstü uygulamasında (`AgyDesk.exe` — Native Rust + WebView2) birleştiren, verilerini tamamen kendi bilgisayarında tutan modern bir çalışma istasyonudur.

Bulut AI modelleri doğrudan **Antigravity CLI (`agy`)** üzerinden çalışır; harici API anahtarı veya karmaşık yapılandırma gerekmez. İstersen yerel **Ollama** modelleriyle çevrimdışı da kullanabilirsin.

---

## 3 Adımda Kolay Kurulum (Terminal Gerektirmez)

### 1. İndir ve Klasöre Çıkar
1. [**Son Sürümü İndir (GitHub Releases)**](https://github.com/Cavvit/agydesk/releases/latest) sayfasına git.
2. En güncel `AgyDesk-vX.Y.Z-win64.zip` dosyasını indir ve bilgisayarında istediğin bir klasöre (ör. `C:\AgyDesk`) çıkar.

> **Not:** Windows SmartScreen ilk açılışta bilinmeyen yayıncı uyarısı gösterirse **Ek bilgi → Yine de çalıştır** seçeneğini kullanabilirsin.

### 2. `AgyDesk.exe` Dosyasına Çift Tıkla
Uygulama ilk kez açıldığında **4 adımlı Kurulum Sihirbazı** otomatik başlar (istediğin adımı **"Şimdilik Geç"** ile atlayabilirsin):

1. **Tanışalım (İsteğe Bağlı):** Adını ve kullanım amacını (Öğrenci, Yazılım, Araştırma, Kişisel) seç.
2. **AI & Giriş (Tek Tık):**
   - `agy` CLI bilgisayarında kurulu değilse **"⚡ Tek Tıkla PowerShell'de Kur"** butonuna bas — resmi kurulum otomatik çalışır.
   - Öğrenciysen ve henüz Gemini paketin yoksa sihirbaz seni doğrudan [**Google AI Öğrenci Planı**](https://gemini.google/students/) sayfasına yönlendirir.
   - **"🔑 Tarayıcıda Google ile Giriş Yap"** butonuna basıp hesabını bağla.
3. **Görünüm:** Canlı önizlemeyle temanı ve yazı boyutunu (`%90` – `%120`) seç.
4. **Hazırsın:** Seçtiğin profile göre hızlı başlangıç kartlarıyla hemen çalışmaya başla.

### 3. Kullanmaya Başla
Hepsi bu kadar! Kurulum sihirbazına veya güncelleme kontrolüne istediğin zaman sağ üstteki **⚙ Ayarlar → 🚀 Başlangıç & Güncelleme** menüsünden tekrar ulaşabilirsin.

---

## Öne Çıkan Özellikler

- **13 Birleşik Tema & Ergonomi Modları (`⇄`):** Karanlık, yüksek kontrast, monokrom ve düşük göz yorgunluğu temaları. Her tema kartındaki `⇄` düğmesiyle alternatif ergonomi tonuna geçebilirsin.
- **Her Monitöre ve Ekrana Uyarlanabilir Görüntü:** Her kullanıcının ekranı farklıdır (laptop IPS/OLED ekranları, harici ofis/oyun monitörleri, farklı parlaklık ve renk gamları). AgyDesk varsayılan olarak tüm standart ekranlarda dengeli ve okunaklı çalışan evrensel profil ile açılır; kendi monitörüne göre **tema varyantları (`⇄`)** ve **yazı boyutu (`%90`–`%120`)** ile görüntüyü anında özelleştirebilirsin. *(Belirli donanım panelleri için eklenen özel renk kalibrasyonları yalnızca o donanım algılandığında devreye girer; diğer monitörlerin görüntüsünü bozmaz.)*
- **Sekme Grupları & Çoklu Çalışma Alanı:** Notlarını, dokümanlarını ve AI oturumlarını renkli sekme gruplarıyla düzenli tut.
- **Yormayan Güncelleme Bildirimi:** Gün içi geliştirme değişiklikleriyle seni rahatsız etmez. Yalnızca yeni bir kararlı sürüm (GitHub Release) yayınlandığında varsayılan **3 günde bir** (Ayarlar'dan **Haftada bir** veya **Kapalı** yapılabilir) sessizce haber verir.
- **Verilerin Sende Kalır:** Kişisel notların (`notes/`) ve sohbet veritabanın (`agydesk.db`) yalnızca kendi bilgisayarında saklanır.
- **Yerel AI Desteği (Ollama):** Bulut kotası veya internet olmadan yerel `http://localhost:11434` üzerinden Ollama modelleriyle çalışabilir.

---

## Güncelleme Nasıl Yapılır?

Yeni sürüm bildirimi geldiğinde:
1. [Releases](https://github.com/Cavvit/agydesk/releases/latest) sayfasından yeni `AgyDesk-vX.Y.Z-win64.zip` paketini indir.
2. Açık olan AgyDesk'i kapat, ZIP içindeki dosyaları mevcut AgyDesk klasörünün üzerine çıkar.
3. Kişisel `notes/` klasörün ve `agydesk.db` veritabanın korunur.

---

## AI İzin Modları

| Mod | Kısayol | Davranış |
| --- | --- | --- |
| 🟢 **Onaylı** | `g` | Dosya değişikliklerinden önce onay kartı gösterir (`--mode accept-edits`) |
| 🟡 **Akıllı** | `y` | Rutin işleri yapar, riskli adımlarda onay ister (`--mode auto`) |
| 🔴 **Tam Otomatik** | `r` | Onay beklemeden doğrudan uygular (`--dangerously-skip-permissions`) |

---

<details>
<summary><strong>Geliştiriciler, Kaynak Koddan Derleme & Android (Termux) Kurulumu</strong></summary>

### Manuel `agy` CLI Kurulumu (PowerShell)
```powershell
irm https://antigravity.google/cli/install.ps1 | iex
```

### Kaynak Koddan Çalıştırma / Derleme (Windows)
```powershell
# Rust Release Derlemesi:
cargo build --manifest-path src-rust/Cargo.toml --release --bin AgyDesk

# Python Backend Alternatifi:
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8765
python -m pytest tests -q
```

### Haftalık / Aralıklı Yeni Sürüm Yayınlama
```powershell
.\scripts\Yeni_Surum_Yayinla.ps1 -Version "2.1.0" -Notes "- Yeni özellikler" -Publish
```

### Tablet / Android (Termux) Kullanımı
```bash
git clone https://github.com/Cavvit/agydesk.git ~/ai-workstation
cd ~/ai-workstation
pip install -r requirements.txt
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8765
# Tarayıcıda aç: http://127.0.0.1:8765
```

### Varsayılan Model Eşlemesi (`agy` CLI)
- **Genel sohbet / orkestrasyon:** `gemini-4-hydrogen-{low|medium|high|xhigh}`
- **Mühendislik / simülasyon / kontrol:** `gemini-4-argon-low` (`--thinking off`)
- **Kodlama / PCB / mimari:** `claude-sonnet-5-5-low` (`--thinking off`)
- **Ağır matematik / ispat / konsey:** `claude-opus-5-5-low` (`--thinking off`)
- **Yerel / çevrimdışı fallback:** Ollama (`http://localhost:11434`, `qwen2.5:14b`)

Her AI oturumu kendi `conversation_id` değerini SQLite'da saklar ve `--conversation <id>` ile çok turlu bağlamı korur (`/clear` ile sıfırlanır).

</details>
