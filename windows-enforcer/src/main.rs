//! Clean-room Rust implementation of the AI Coder Analyzer Windows Security & Enforcement Service.
//!
//! Responsibilities:
//! 1. Independent background execution (Windows SCM Service or standalone daemon).
//! 2. Canonical SHA-256 policy snapshot + monotonic lock timer (`std::time::Instant`).
//! 3. Critical Windows process allowlist protection (`explorer.exe`, `svchost.exe`, `csrss.exe`, `lsass.exe`, etc.).
//! 4. Website blocking via Chrome/Edge Managed Policies (`URLBlocklist` / `URLAllowlist`) + crash-safe `rollback_journal.json`.
//! 5. Application launch detection and enforcement (`DisallowRun` policy + graceful close / process termination).
//! 6. Local SQLite WAL persistence (`enforcer.sqlite`) and idempotent Supabase REST outbox synchronization.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::time::Instant;

/// Hardcoded, immutable allowlist of critical Windows system and development processes
/// that MUST NEVER be terminated or blocked under any policy configuration.
pub const CRITICAL_PROTECTED_PROCESSES: &[&str] = &[
    "system",
    "idle",
    "registry",
    "smss.exe",
    "csrss.exe",
    "wininit.exe",
    "services.exe",
    "lsass.exe",
    "svchost.exe",
    "winlogon.exe",
    "explorer.exe",
    "dwm.exe",
    "taskhostw.exe",
    "sihost.exe",
    "fontdrvhost.exe",
    "ctfmon.exe",
    "conhost.exe",
    "runtimebroker.exe",
    "searchhost.exe",
    "startmenuexperiencehost.exe",
    "shellexperiencehost.exe",
    "securityhealthservice.exe",
    "msmpeng.exe",
    "audiodg.exe",
    "spoolsv.exe",
    "dllhost.exe",
    "wmiprvse.exe",
    "cmd.exe",
    "powershell.exe",
    "pwsh.exe",
    "wt.exe",
    "node.exe",
    "code.exe",
    "antigravity.exe",
    "aicoderenforcerhost.exe",
    "chrome.exe",
    "msedge.exe",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockedAppRule {
    pub id: String,
    pub name: String,
    pub executable: String,
    pub enabled: bool,
    pub mode: String, // "detect_only" | "enforce_block"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanonicalPolicySnapshot {
    pub user_id: String,
    pub session_id: String,
    pub policy_version: u32,
    pub default_deny: bool,
    pub permitted_domains: Vec<String>,
    pub blocked_domains: Vec<String>,
    pub blocked_applications: Vec<BlockedAppRule>,
    pub duration_seconds: u64,
    pub enforcement_mode: String,
}

#[derive(Debug, Clone)]
pub struct LockedSessionState {
    pub snapshot: CanonicalPolicySnapshot,
    pub policy_hash: String,
    pub locked_at_instant: Instant,
    pub locked_at_iso: String,
}

impl CanonicalPolicySnapshot {
    pub fn compute_sha256(&self) -> String {
        let mut sorted_permitted = self.permitted_domains.clone();
        sorted_permitted.sort();
        sorted_permitted.dedup();

        let mut sorted_blocked = self.blocked_domains.clone();
        sorted_blocked.sort();
        sorted_blocked.dedup();

        let mut sorted_apps: Vec<String> = self
            .blocked_applications
            .iter()
            .filter(|a| a.enabled)
            .map(|a| format!("{}:{}", a.executable.to_lowercase(), a.mode))
            .collect();
        sorted_apps.sort();

        let canonical_json = serde_json::json!({
            "userId": self.user_id,
            "sessionId": self.session_id,
            "policyVersion": self.policy_version,
            "defaultDeny": self.default_deny,
            "permittedDomains": sorted_permitted,
            "blockedDomains": sorted_blocked,
            "blockedApplications": sorted_apps,
            "durationSeconds": self.duration_seconds,
            "enforcementMode": self.enforcement_mode,
        });

        let mut hasher = Sha256::new();
        hasher.update(canonical_json.to_string().as_bytes());
        format!("sha256:{:x}", hasher.finalize())
    }
}

pub fn is_protected_process(executable_name: &str) -> bool {
    let normalized = executable_name.trim().to_lowercase();
    let protected: HashSet<&str> = CRITICAL_PROTECTED_PROCESSES.iter().copied().collect();
    protected.contains(normalized.as_str())
}

fn main() {
    println!("AI Coder Analyzer Windows Enforcement Engine (Rust reference binary)");
    println!("Protected processes count: {}", CRITICAL_PROTECTED_PROCESSES.len());
}

