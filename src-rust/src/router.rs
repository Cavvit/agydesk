use crate::config::{is_restricted_session, provider_spec, FALLBACK_THRESHOLD};
use once_cell::sync::Lazy;
use regex::Regex;
use serde::Serialize;

static LIGHT_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\b(özetle|özet çıkar|ses kaydı|ses deşifre|deşifre|whisper|ocr|el yazısı|çevir|tercüme|biçimlendir|formatla|yazım düzelt|imla)\b").unwrap()
});
/// Requests asking for image generation, visual explanations, diagrams, or infographics.
static VISUAL_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(görsel üret|görsel oluştur|görsel ekle|görsel anlatım|resim üret|resim oluştur|resim çiz|infografik|diyagram|şema çiz|illüstrasyon|grafik çiz|mermaid|nano banana)").unwrap()
});
/// Requests involving AgyDesk modules, UI/settings changes, note/PDF/web work, file/folder operations,
/// or real actions require tool access and must never be sent to the toolless local model.
static ACTION_OR_APP_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(agypet|agyped|agydesk|agynote|agystudy|agycal|agyai|agydikte|zihin ağacı|sağ tık|ayarlar|ayarlardan|metin balonu|buton|menü|sekme|kısayol|bildirim|ekran|pencere|dosya|klasör|hata|bug|düzelt|ekle|kaldır|değiştir|güncelle|çalıştır|derle|build|commit|\bgit\b|tarayıcı|yazdır|not oluştur|not çıkar|not yaz|kaydet|\bpdf\b|sunum|slayt|excel|araştır|webde ara|internette ara|sınav hazırla|soru hazırla)").unwrap()
});
static NEON_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\bneon\b").unwrap()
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

fn pick(text: &str, skill: Option<&str>, restricted: bool) -> (&'static str, String) {
    let is_browser = skill == Some("browser")
        || text.trim_start().to_ascii_lowercase().starts_with("/browser");
    if is_browser {
        if MATH_RE.is_match(text) || HARD_RE.is_match(text) || CARBON_RE.is_match(text) {
            return ("gemini-neon", "/browser + analiz → Gemini 4 Neon".to_string());
        }
        return ("gemini-hydrogen", "/browser (Chrome MCP) → Gemini 4 Hydrogen".to_string());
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
    let has_heavy_or_action = VISUAL_RE.is_match(text)
        || ACTION_OR_APP_RE.is_match(text)
        || CODE_RE.is_match(text)
        || HARD_RE.is_match(text)
        || MATH_RE.is_match(text)
        || CARBON_RE.is_match(text);
    if LIGHT_RE.is_match(text) && !has_heavy_or_action {
        return ("local", "basit görev → yerel (kota harcanmaz)".to_string());
    }
    if restricted {
        // AgyNote & AgyStudy: NEVER burn Claude Opus/Sonnet or Carbon quota; use Neon for heavy study/math and Hydrogen for general chat.
        if MATH_RE.is_match(text) || HARD_RE.is_match(text) || CARBON_RE.is_match(text) || CODE_RE.is_match(text) {
            return ("gemini-neon", "derin çalışma/matematik → Gemini 4 Neon".to_string());
        }
        if VISUAL_RE.is_match(text) {
            return ("gemini-hydrogen", "görsel anlatım/üretim → Gemini 4 Hydrogen (Nano Banana)".to_string());
        }
        if ACTION_OR_APP_RE.is_match(text) {
            return ("gemini-hydrogen", "uygulama/araç görevi → Gemini 4 Hydrogen".to_string());
        }
        return ("gemini-hydrogen", "genel sohbet → Gemini 4 Hydrogen".to_string());
    }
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
    if ACTION_OR_APP_RE.is_match(text) {
        return ("gemini-hydrogen", "uygulama/araç görevi → Gemini 4 Hydrogen".to_string());
    }
    ("gemini-hydrogen", "genel sohbet → ana model".to_string())
}

/// True when fast rules did not decisively classify the request and a quick local
/// "traffic cop" model call can decide between LOCAL / CLOUD / DEEP.
pub fn is_ambiguous_auto(text: &str, skill: Option<&str>, has_images: bool) -> bool {
    let trimmed = text.trim();
    if trimmed.chars().count() < 8 || skill.is_some() || has_images {
        return false;
    }
    if trimmed.to_ascii_lowercase().starts_with("/browser") {
        return false;
    }
    !(NEON_RE.is_match(trimmed)
        || LIGHT_RE.is_match(trimmed)
        || VISUAL_RE.is_match(trimmed)
        || ACTION_OR_APP_RE.is_match(trimmed)
        || CODE_RE.is_match(trimmed)
        || HARD_RE.is_match(trimmed)
        || MATH_RE.is_match(trimmed)
        || CARBON_RE.is_match(trimmed))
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
    let restricted = is_restricted_session(session);
    let (mut prov, mut reason) = pick(text, skill, restricted);
    if has_images && prov == "local" {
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
    let (mut prov, mut reason) = pick(text, skill, true);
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
        assert_eq!(d.provider, "gemini-hydrogen");
        assert!(!is_ambiguous_auto(prompt, None, false));
    }

    #[test]
    fn visual_and_nano_banana_requests_route_to_cloud() {
        for prompt in [
            "görsel üret",
            "bu notu özetle ve görsel anlatım kullan",
            "mikroişlemci mimarisi için infografik oluştur",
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
}
