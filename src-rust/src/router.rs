use crate::config::{is_restricted_session, provider_spec, FALLBACK_THRESHOLD};
use once_cell::sync::Lazy;
use regex::Regex;
use serde::Serialize;

static LIGHT_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\b(özetle|özet çıkar|ses kaydı|ses deşifre|deşifre|whisper|ocr|el yazısı|çevir|tercüme|biçimlendir|formatla|yazım düzelt|imla)\b").unwrap()
});
/// Requests asking for image generation, visual explanations, diagrams, or infographics.
static VISUAL_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(görsel üret|görsel oluştur|görsel ekle|görsel anlatım|görsel ile|görselle|görsel olarak|görselleştir|çizerek anlat|resim üret|resim oluştur|resim çiz|infografik|diyagram|şema çiz|illüstrasyon|grafik çiz|mermaid|nano banana)").unwrap()
});
/// Simple/quick app, UI, file, or document actions → Hydrogen (fast cloud tool-use).
static ACTION_OR_APP_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(agypet|agyped|agydesk|agynote|agystudy|agycal|agyai|agydikte|zihin ağacı|sağ tık|ayarlar|ayarlardan|metin balonu|buton|menü|sekme|kısayol|bildirim|ekran|pencere|dosya|klasör|\bekle|\bkaldır|değiştir|güncelle|çalıştır|tarayıcı|yazdır|not oluştur|not çıkar|not yaz|kaydet|\bpdf\b|sunum|slayt|excel)").unwrap()
});
/// Multi-step engineering, troubleshooting, setup, sync, build, or web-research tasks → Helium.
static BALANCED_WORK_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(\bhata|\bbug\b|düzelt|çalışmıyor|olmuyor|takıldı|açılmıyor|bozuldu|sorun|derle|\bbuild\b|\bcommit\b|\bgit\b|senkron|\bsync\b|oauth|token|kurulum|entegrasyon|veritabanı|\bsql\b|sqlite|terminal|powershell|sunucu|server|endpoint|webhook|\bjson\b|yapılandır|araştır|webde ara|internette ara|incele|analiz|rapor|planla|strateji|değerlendir|tasarla)").unwrap()
});
/// Balanced study, pedagogical, comparative, or problem-strategy requests → Helium.
static STUDY_OR_BALANCED_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(soru hazırla|sınav hazırla|quiz|test hazırla|örnek soru|karşılaştır|farkı nedir|farkları|nasıl uygulanır|hangi yöntem|hangi konuda|adım adım anlat|mantığını anlat|kavram|çalışma planı|çözüm yolu|birlikte çözelim|neden böyle)").unwrap()
});
static NEON_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\bneon\b").unwrap()
});
static HELIUM_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\bhelium\b").unwrap()
});
static MATH_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)ispat|türev|integral|matematik|denklem|limit|olasılık|fourier|laplace").unwrap()
});
static CARBON_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)carbon|argon|simülasyon|kontrol sistemi|bode|transfer fonksiyonu|elektromanyetik").unwrap()
});
static HARD_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)mimari|tasarım kararı|zor hata|kritik|derin").unwrap()
});
static CODE_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\bkod\b|pcb|refactor|patch|fonksiyon|script|spice|backend|\bapi\b|python|javascript").unwrap()
});

pub fn is_visual_request(text: &str) -> bool {
    VISUAL_RE.is_match(text)
}

pub const CLOUD_CHAIN: &[&str] = &[
    "gemini-hydrogen",
    "gemini-helium",
    "gemini-neon",
    "gemini-argon",
    "claude-sonnet",
    "claude-opus",
];

pub const CLOUD_CHAIN_RESTRICTED: &[&str] = &[
    "gemini-hydrogen",
    "gemini-helium",
    "gemini-neon",
];

const LOCAL_SKILLS: &[&str] = &[
    "ozet", "whisper", "graphify", "verify-and-stop", "caveman-commit", "caveman-review", "spice",
];
const OPUS_SKILLS: &[&str] = &["llm-council", "boost"];
const SONNET_SKILLS: &[&str] = &[
    "surgical-patch", "safe-refactor", "lean-build", "investigate-first", "pcb",
    "teardown", "taste", "replica-skill", "plan", "goal",
];

#[derive(Clone, Debug, Serialize)]
pub struct Decision {
    pub provider: String,
    pub label: String,
    pub reason: String,
    pub fallback: bool,
}

pub fn is_scarce_provider(prov: &str) -> bool {
    matches!(
        prov,
        "claude-opus" | "claude-sonnet" | "gemini-argon" | "gemini-carbon"
    )
}

#[derive(Clone, Debug, Default)]
pub struct RouteCtx<'a> {
    pub session: &'a str,
    pub text: &'a str,
    pub skill: Option<&'a str>,
    pub has_images: bool,
    pub source_count: usize,
    pub last_provider: Option<&'a str>,
}

fn is_substantial_or_multi_sentence(text: &str) -> bool {
    let trimmed = text.trim();
    let len = trimmed.chars().count();
    if len >= 180 {
        return true;
    }
    let sentence_breaks = trimmed
        .chars()
        .filter(|&c| c == '.' || c == '?' || c == '!' || c == '\n')
        .count();
    len >= 110 && (sentence_breaks >= 2 || trimmed.contains('?'))
}

fn pick_with_ctx(ctx: &RouteCtx, restricted: bool) -> (&'static str, String) {
    let text = ctx.text;
    let skill = ctx.skill;
    let is_browser = skill == Some("browser")
        || text.trim_start().to_ascii_lowercase().starts_with("/browser");
    if is_browser {
        if MATH_RE.is_match(text) || HARD_RE.is_match(text) || CARBON_RE.is_match(text) || CODE_RE.is_match(text) {
            return ("gemini-neon", "/browser + analiz → Gemini 4 Neon".to_string());
        }
        return ("gemini-helium", "/browser (Chrome MCP) → Gemini 4 Helium".to_string());
    }
    if let Some(s) = skill {
        if LOCAL_SKILLS.contains(&s) {
            return ("local", format!("skill '{}' yerelde çalışır", s));
        }
        if OPUS_SKILLS.contains(&s) {
            if restricted {
                return ("gemini-neon", format!("skill '{}' → Gemini 4 Neon (AgyNote/AgyStudy)", s));
            }
            return ("claude-opus", format!("skill '{}' ağır akıl yürütme", s));
        }
        if SONNET_SKILLS.contains(&s) {
            if restricted {
                return ("gemini-neon", format!("skill '{}' → Gemini 4 Neon (AgyNote/AgyStudy)", s));
            }
            return ("claude-sonnet", format!("skill '{}' kodlama/planlama", s));
        }
    }
    if NEON_RE.is_match(text) {
        return ("gemini-neon", "Gemini 4 Neon seçildi".to_string());
    }
    if HELIUM_RE.is_match(text) {
        return ("gemini-helium", "Gemini 4 Helium seçildi".to_string());
    }
    let has_heavy_or_action = VISUAL_RE.is_match(text)
        || ACTION_OR_APP_RE.is_match(text)
        || BALANCED_WORK_RE.is_match(text)
        || STUDY_OR_BALANCED_RE.is_match(text)
        || CODE_RE.is_match(text)
        || HARD_RE.is_match(text)
        || MATH_RE.is_match(text)
        || CARBON_RE.is_match(text);
    if LIGHT_RE.is_match(text) && !has_heavy_or_action && ctx.source_count == 0 {
        return ("local", "basit görev → yerel (kota harcanmaz)".to_string());
    }
    if restricted {
        // AgyNote & AgyStudy: NEVER burn Claude Opus/Sonnet or Carbon quota; use Neon for heavy study/math, Helium for balanced study, Hydrogen for quick tasks.
        if MATH_RE.is_match(text) || HARD_RE.is_match(text) || CARBON_RE.is_match(text) || CODE_RE.is_match(text) {
            return ("gemini-neon", "derin çalışma/matematik → Gemini 4 Neon".to_string());
        }
        if VISUAL_RE.is_match(text) {
            return ("gemini-hydrogen", "görsel anlatım/üretim → Gemini 4 Hydrogen (Nano Banana)".to_string());
        }
    } else {
        if VISUAL_RE.is_match(text) {
            if MATH_RE.is_match(text) {
                return ("gemini-neon", "görsel anlatım + matematik → Gemini 4 Neon (Nano Banana)".to_string());
            }
            return ("gemini-hydrogen", "görsel üretim/anlatım → Gemini 4 Hydrogen (Nano Banana)".to_string());
        }
        if HARD_RE.is_match(text) {
            return ("claude-opus", "mimari/kritik analiz → Opus".to_string());
        }
        if MATH_RE.is_match(text) {
            return ("gemini-neon", "matematik analizi → Gemini 4 Neon".to_string());
        }
        if CARBON_RE.is_match(text) {
            return ("gemini-argon", "mühendislik/derin analiz → Gemini 4 Carbon".to_string());
        }
        if CODE_RE.is_match(text) {
            return ("claude-sonnet", "kodlama → Sonnet".to_string());
        }
    }

    if STUDY_OR_BALANCED_RE.is_match(text) {
        return ("gemini-helium", "çalışma/analiz görevi → Gemini 4 Helium".to_string());
    }
    if BALANCED_WORK_RE.is_match(text) {
        return ("gemini-helium", "çok adımlı/teknik görev → Gemini 4 Helium".to_string());
    }

    // Screenshot / image inspection (beyond simple OCR/summary handled above) benefits from Helium.
    if ctx.has_images {
        return ("gemini-helium", "görsel/ekran inceleme → Gemini 4 Helium".to_string());
    }

    // Sticky conversation continuity: avoid dropping back to Hydrogen on follow-up turns
    // even when they mention a file/action word (e.g., "indirdim dosyaya bak", "devam et").
    let trimmed = text.trim();
    let char_len = trimmed.chars().count();
    if let Some(lp) = ctx.last_provider {
        if char_len >= 6 {
            if lp == "gemini-neon" {
                return ("gemini-neon", "sohbet devamlılığı → Gemini 4 Neon".to_string());
            }
            if lp == "gemini-helium" {
                return ("gemini-helium", "sohbet devamlılığı → Gemini 4 Helium".to_string());
            }
            if is_scarce_provider(lp) {
                return ("gemini-helium", "sohbet devamlılığı (kota korumalı) → Gemini 4 Helium".to_string());
            }
        }
    }

    // Source-aware routing: working over attached documents/notes benefits from Helium synthesis.
    if ctx.source_count >= 3 && char_len >= 40 {
        return ("gemini-helium", "çoklu kaynak çalışması → Gemini 4 Helium".to_string());
    }
    if ctx.source_count >= 1 && (char_len >= 60 || trimmed.contains('?')) {
        return ("gemini-helium", "kaynaklı çalışma → Gemini 4 Helium".to_string());
    }

    // Word-agnostic depth signal: multi-sentence or detailed requests route to Helium.
    if is_substantial_or_multi_sentence(trimmed) {
        return ("gemini-helium", "detaylı istek → Gemini 4 Helium".to_string());
    }

    if ACTION_OR_APP_RE.is_match(text) {
        return ("gemini-hydrogen", "hızlı uygulama/araç görevi → Gemini 4 Hydrogen".to_string());
    }

    if restricted {
        ("gemini-hydrogen", "genel sohbet → Gemini 4 Hydrogen".to_string())
    } else {
        ("gemini-hydrogen", "genel sohbet → ana model".to_string())
    }
}

/// True when fast rules did not decisively classify the request and a quick local
/// "traffic cop" model call can decide between LOCAL / FAST / BALANCED / DEEP.
pub fn is_ambiguous_auto(text: &str, skill: Option<&str>, has_images: bool) -> bool {
    let trimmed = text.trim();
    if trimmed.chars().count() < 8 || skill.is_some() || has_images {
        return false;
    }
    if trimmed.to_ascii_lowercase().starts_with("/browser") {
        return false;
    }
    !(NEON_RE.is_match(trimmed)
        || HELIUM_RE.is_match(trimmed)
        || LIGHT_RE.is_match(trimmed)
        || VISUAL_RE.is_match(trimmed)
        || ACTION_OR_APP_RE.is_match(trimmed)
        || CODE_RE.is_match(trimmed)
        || HARD_RE.is_match(trimmed)
        || MATH_RE.is_match(trimmed)
        || CARBON_RE.is_match(trimmed))
}

pub fn route_with_context<F>(ctx: &RouteCtx, pct_of: F) -> Decision
where
    F: Fn(&str) -> u32,
{
    let restricted = is_restricted_session(ctx.session);
    let (mut prov, mut reason) = pick_with_ctx(ctx, restricted);
    if ctx.has_images && prov == "local" {
        prov = "gemini-hydrogen";
        reason = "görsel analizi → multimodal bulut modeli".to_string();
    }
    let spec = provider_spec(prov);
    let pct = if spec.cloud { pct_of(prov) } else { 0 };
    let threshold = *FALLBACK_THRESHOLD;
    let chain = if restricted { CLOUD_CHAIN_RESTRICTED } else { CLOUD_CHAIN };

    if spec.cloud && pct >= threshold {
        for &alt in chain {
            if alt != prov && pct_of(alt) < threshold {
                let alt_spec = provider_spec(alt);
                return Decision {
                    provider: alt.to_string(),
                    label: alt_spec.label.to_string(),
                    reason: format!("{} kotası dolu → {}", spec.label, alt_spec.label),
                    fallback: true,
                };
            }
        }
        let loc_spec = provider_spec("local");
        return Decision {
            provider: "local".to_string(),
            label: loc_spec.label.to_string(),
            reason: format!("{} kotası %{} ≥ %{} → yerele düşürüldü", spec.label, pct, threshold),
            fallback: true,
        };
    }

    Decision {
        provider: prov.to_string(),
        label: spec.label.to_string(),
        reason,
        fallback: false,
    }
}

pub fn route_for_session<F>(
    session: &str,
    text: &str,
    skill: Option<&str>,
    has_images: bool,
    pct_of: F,
) -> Decision
where
    F: Fn(&str) -> u32,
{
    let ctx = RouteCtx {
        session,
        text,
        skill,
        has_images,
        source_count: 0,
        last_provider: None,
    };
    route_with_context(&ctx, pct_of)
}

pub fn fallback_non_scarce<F>(
    text: &str,
    skill: Option<&str>,
    has_images: bool,
    pct_of: F,
    rejected_label: Option<&str>,
) -> Decision
where
    F: Fn(&str) -> u32,
{
    let ctx = RouteCtx {
        session: "side_ai",
        text,
        skill,
        has_images,
        source_count: 0,
        last_provider: None,
    };
    let (mut prov, mut reason) = pick_with_ctx(&ctx, true);
    if has_images && prov == "local" {
        prov = "gemini-hydrogen";
        reason = "görsel analizi → multimodal bulut modeli".to_string();
    }
    let spec = provider_spec(prov);
    let pct = if spec.cloud { pct_of(prov) } else { 0 };
    let threshold = *FALLBACK_THRESHOLD;

    if spec.cloud && pct >= threshold {
        for &alt in CLOUD_CHAIN_RESTRICTED {
            if alt != prov && pct_of(alt) < threshold {
                let alt_spec = provider_spec(alt);
                let r = match rejected_label {
                    Some(lbl) => format!("{} yerine → {}", lbl, alt_spec.label),
                    None => format!("{} kotası dolu → {}", spec.label, alt_spec.label),
                };
                return Decision {
                    provider: alt.to_string(),
                    label: alt_spec.label.to_string(),
                    reason: r,
                    fallback: true,
                };
            }
        }
        let loc_spec = provider_spec("local");
        let r = match rejected_label {
            Some(lbl) => format!("{} yerine → {}", lbl, loc_spec.label),
            None => format!("{} kotası %{} ≥ %{} → yerele düşürüldü", spec.label, pct, threshold),
        };
        return Decision {
            provider: "local".to_string(),
            label: loc_spec.label.to_string(),
            reason: r,
            fallback: true,
        };
    }

    if let Some(lbl) = rejected_label {
        reason = format!("{} yerine → {}", lbl, spec.label);
    }
    Decision {
        provider: prov.to_string(),
        label: spec.label.to_string(),
        reason,
        fallback: rejected_label.is_some(),
    }
}

/// Auto-routing specifically for Claude Code CLI (`claude`):
/// general chat → Haiku, coding/math/deep study → Sonnet, critical architecture → Opus (unrestricted only).
pub fn route_for_claude<F>(
    session: &str,
    text: &str,
    skill: Option<&str>,
    pct_of: F,
) -> Decision
where
    F: Fn(&str) -> u32,
{
    let restricted = is_restricted_session(session);
    let (prov, reason) = if let Some(s) = skill {
        if OPUS_SKILLS.contains(&s) && !restricted {
            ("claude-opus", format!("skill '{}' ağır akıl yürütme → Opus", s))
        } else if OPUS_SKILLS.contains(&s) || SONNET_SKILLS.contains(&s) {
            ("claude-sonnet", format!("skill '{}' → Sonnet", s))
        } else {
            ("claude-haiku", format!("skill '{}' → Haiku", s))
        }
    } else if HARD_RE.is_match(text) && !restricted {
        ("claude-opus", "mimari/kritik analiz → Opus".to_string())
    } else if MATH_RE.is_match(text)
        || HARD_RE.is_match(text)
        || CARBON_RE.is_match(text)
        || CODE_RE.is_match(text)
    {
        ("claude-sonnet", "derin çalışma/kodlama → Sonnet".to_string())
    } else {
        ("claude-haiku", "genel sohbet → Haiku".to_string())
    };

    let spec = provider_spec(prov);
    let threshold = *FALLBACK_THRESHOLD;
    if pct_of(prov) >= threshold && prov != "claude-haiku" && pct_of("claude-haiku") < threshold {
        let alt = provider_spec("claude-haiku");
        return Decision {
            provider: "claude-haiku".to_string(),
            label: alt.label.to_string(),
            reason: format!("{} kotası dolu → {}", spec.label, alt.label),
            fallback: true,
        };
    }

    Decision {
        provider: prov.to_string(),
        label: spec.label.to_string(),
        reason,
        fallback: false,
    }
}

#[allow(dead_code)]
pub fn route<F>(text: &str, skill: Option<&str>, has_images: bool, pct_of: F) -> Decision
where
    F: Fn(&str) -> u32,
{
    route_for_session("ai1", text, skill, has_images, pct_of)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upgrades_local_pick_when_images_present() {
        let d = route("bu görseli özetle", None, true, |_| 0);
        assert_eq!(d.provider, "gemini-hydrogen");
        assert!(!d.fallback);
    }

    #[test]
    fn keeps_local_when_no_images() {
        let d = route("dersi özetle", None, false, |_| 0);
        assert_eq!(d.provider, "local");
    }

    #[test]
    fn agypet_sound_feature_request_routes_to_cloud_not_local() {
        let prompt = "AgyPed çok eğlenceli ama AgyPedin ayarlardan görünümünü kapattığım zaman veya sağ tık ile kapattığım zaman ses çıkarmamasını istiyorum. Ayrıca sesini kapattığım zaman da ses çıkarmasın sadece üstüne tıkladığımda replikler üstündeki metin balonunda görünsün";
        let d = route(prompt, None, false, |_| 0);
        assert_eq!(d.provider, "gemini-helium");
        assert!(!is_ambiguous_auto(prompt, None, false));

        // Short simple app command stays fast on Hydrogen
        let quick = route("AgyPet sesini kapat", None, false, |_| 0);
        assert_eq!(quick.provider, "gemini-hydrogen");
    }

    #[test]
    fn browser_screenshot_and_troubleshooting_avoid_hydrogen_trap() {
        let b = route("/browser Nerde daha açık ol yada sen bak", None, true, |_| 0);
        assert_eq!(b.provider, "gemini-helium");

        let img = route("bu ekranda nereye tıklayayım?", None, true, |_| 0);
        assert_eq!(img.provider, "gemini-helium");

        let sync = route("Google Calendar senkronizasyon kurulumu yapalım", None, false, |_| 0);
        assert_eq!(sync.provider, "gemini-helium");

        let follow_up_file = route_with_context(
            &RouteCtx {
                session: "ai1",
                text: "indirdim dosyayı bak",
                skill: None,
                has_images: false,
                source_count: 0,
                last_provider: Some("gemini-helium"),
            },
            |_| 0,
        );
        assert_eq!(follow_up_file.provider, "gemini-helium");
    }

    #[test]
    fn visual_and_nano_banana_requests_route_to_cloud() {
        for prompt in [
            "görsel üret",
            "bu notu özetle ve görsel anlatım kullan",
            "mikroişlemci mimarisi için infografik oluştur",
            "Görsel ile anlatır mısın? g = 1 çemberi nerde",
            "bunu çizerek anlat",
        ] {
            let d = route(prompt, None, false, |_| 0);
            assert_eq!(d.provider, "gemini-hydrogen", "prompt={prompt}");
            assert!(is_visual_request(prompt));
        }
    }

    #[test]
    fn ambiguous_auto_identifies_unclear_prompts_only() {
        assert!(is_ambiguous_auto("kahve demleme tekniklerini karşılaştırır mısın", None, false));
        assert!(!is_ambiguous_auto("dersi özetle", None, false));
        assert!(!is_ambiguous_auto("merhaba", None, false));
        assert!(!is_ambiguous_auto("AgyPet sesini kapat", None, false));
    }

    #[test]
    fn restricted_sessions_never_use_opus_sonnet_or_argon() {
        for sess in ["side_ai", "src_ai", "src_ai__isg"] {
            for prompt in [
                "bu diferansiyel denklemi çöz ve ispatla",
                "kritik mimari tasarım kararı derin incele",
                "bode transfer fonksiyonu elektromanyetik",
                "python kod script fonksiyon yaz",
            ] {
                let d = route_for_session(sess, prompt, None, false, |_| 0);
                assert_eq!(d.provider, "gemini-neon", "sess={sess} prompt={prompt}");
            }
            // Even when Gemini quota is 100%, restricted sessions fall back to local, never Claude/Argon
            let fb = route_for_session(sess, "denklem çöz", None, false, |p| {
                if p.starts_with("gemini-") { 100 } else { 0 }
            });
            assert_eq!(fb.provider, "local");
        }
    }

    #[test]
    fn scarce_providers_detected_and_non_scarce_fallback_avoids_them() {
        for p in ["claude-opus", "claude-sonnet", "gemini-argon", "gemini-carbon"] {
            assert!(is_scarce_provider(p), "expected scarce: {p}");
        }
        for p in ["gemini-neon", "gemini-hydrogen", "local"] {
            assert!(!is_scarce_provider(p), "expected non-scarce: {p}");
        }

        let d_code = fallback_non_scarce("python kod yaz", None, false, |_| 0, Some("Claude Sonnet 5.5"));
        assert_eq!(d_code.provider, "gemini-neon");
        assert!(d_code.reason.contains("Claude Sonnet 5.5"));

        let d_eng = fallback_non_scarce("bode transfer fonksiyonu", None, false, |_| 0, Some("Gemini 4 Carbon"));
        assert_eq!(d_eng.provider, "gemini-neon");

        let d_full = fallback_non_scarce("kritik mimari analiz", None, false, |p| {
            if p.starts_with("gemini-") { 100 } else { 0 }
        }, Some("Claude Opus 5.5"));
        assert_eq!(d_full.provider, "local");
    }

    #[test]
    fn claude_auto_routes_haiku_sonnet_opus() {
        let chat = route_for_claude("side_ai", "merhaba nasılsın", None, |_| 0);
        assert_eq!(chat.provider, "claude-haiku");

        let study = route_for_claude("src_ai", "bu python kodunu düzelt", None, |_| 0);
        assert_eq!(study.provider, "claude-sonnet");

        let study_hard = route_for_claude("side_ai", "kritik mimari tasarım", None, |_| 0);
        assert_eq!(study_hard.provider, "claude-sonnet");

        let full_hard = route_for_claude("ai1", "kritik mimari tasarım", None, |_| 0);
        assert_eq!(full_hard.provider, "claude-opus");
    }

    #[test]
    fn study_question_prep_and_detailed_prompts_route_to_helium() {
        let prompt = "Bana her konudan birer soru hazırlar mısın? Sonra seninle her soru için çözümü nasıl yaparım konuşuruz. Şu an ne yapacağımı biliyorum ama hangi konuda ve problemde hangisini uygulayacağımı tam bilmiyorum kafamda daha iyi oturur.";
        for sess in ["ai1", "src_ai", "side_ai"] {
            let d = route_for_session(sess, prompt, None, false, |_| 0);
            assert_eq!(d.provider, "gemini-helium", "sess={sess}");
        }
        assert!(is_ambiguous_auto(prompt, None, false));

        // Word-agnostic multi-sentence prompt with no special keywords
        let generic_detailed = "Bugün iki farklı yaklaşımı kafamda oturtmaya çalışıyorum. İlk yaklaşımda hız kazanıyorum ama uzun vadede esneklik kaybediyorum. Sence bu dengede nasıl bir yol izlemeliyim?";
        let d_gen = route_for_session("ai1", generic_detailed, None, false, |_| 0);
        assert_eq!(d_gen.provider, "gemini-helium");
    }

    #[test]
    fn sticky_continuity_and_sources_avoid_hydrogen_drop() {
        let follow_up_helium = route_with_context(
            &RouteCtx {
                session: "src_ai",
                text: "peki ikinci soruyu nasıl çözelim?",
                skill: None,
                has_images: false,
                source_count: 0,
                last_provider: Some("gemini-helium"),
            },
            |_| 0,
        );
        assert_eq!(follow_up_helium.provider, "gemini-helium");

        let follow_up_neon = route_with_context(
            &RouteCtx {
                session: "ai1",
                text: "bunun bir sonraki adımına geçelim",
                skill: None,
                has_images: false,
                source_count: 0,
                last_provider: Some("gemini-neon"),
            },
            |_| 0,
        );
        assert_eq!(follow_up_neon.provider, "gemini-neon");

        let follow_up_scarce = route_with_context(
            &RouteCtx {
                session: "ai1",
                text: "devam et bakalım ne oluyor",
                skill: None,
                has_images: false,
                source_count: 0,
                last_provider: Some("claude-sonnet"),
            },
            |_| 0,
        );
        assert_eq!(follow_up_scarce.provider, "gemini-helium");

        let with_sources = route_with_context(
            &RouteCtx {
                session: "ai1",
                text: "bunları sırayla nasıl ele almalıyım?",
                skill: None,
                has_images: false,
                source_count: 2,
                last_provider: None,
            },
            |_| 0,
        );
        assert_eq!(with_sources.provider, "gemini-helium");
    }
}
