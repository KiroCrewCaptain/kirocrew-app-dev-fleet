import { activeLocale, compareText, fmtNumber, fmtNumber as fmtNumber$1, fmtRelative, useAppApi, useAppInfo, useChatLauncher, useLanguageGeneration, useNotify } from "@kirocrew/app-sdk";
import { forwardRef, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import { Badge, Btn, Clickable, ContentSkeleton, EmptyState, ErrorNotice, InfoTip, Modal, PageHeader, SearchInput } from "@kirocrew/app-sdk/ui";
import { AlertTriangle, Check, ChevronRight, CircleCheck, CircleDashed, CircleX, Cloud, Ellipsis, ExternalLink, FileText, GitBranch, GitCommit, GitPullRequest, Hammer, Info, KeyRound, LoaderCircle, MinusCircle, Monitor, Play, Plus, RefreshCw, Rocket, RotateCcw, RotateCw, Server, ShieldAlert, Square, Tag, Trash2, Undo2, Video, X } from "lucide-react";
import { createPortal } from "react-dom";
// src/appName.ts
/**
* The name this app is installed under: THE one place the page spells it.
*
* The host hands the page its record (`useAppInfo().name`), which the root component
* binds before any child renders. Every route, query key and storage key the page
* uses is built from it, so a copy installed under another name shares none of them.
* Before the bind, and for a name that is not a valid app name, the manifest's name
* is used. `tests/test_dev_fleet_app_name.py` fails when the literal appears anywhere
* else in `ui/src`.
*/
/** The manifest's `name`: the fallback until the host names the app. */
var DEFAULT_APP_NAME = "dev-fleet";
var VALID = /^[a-z0-9][a-z0-9-]{0,63}$/;
var current = DEFAULT_APP_NAME;
/** Take the host's name for this app; anything that is not a valid name is ignored. */
function bindAppName(value) {
	current = typeof value === "string" && VALID.test(value) ? value : DEFAULT_APP_NAME;
}
/** The name the host installed this app under. */
function appName() {
	return current;
}
/** The app's own backend, behind the gateway's proxy. */
var appBase = () => `/apps/${current}/api`;
/** The routes the gateway serves for this app (its hook routes). */
var gatewayBase = () => `/api/apps/${current}`;
/** This app's entry on the Apps page. */
var appDetailPath = () => `/apps/detail/${current}`;
/** A React Query key in this app's own namespace (the host may share one client). */
var appQueryKey = (...parts) => [current, ...parts];
/** A browser storage key in this app's own namespace. */
var appStorageKey = (suffix) => `kc-${current}-${suffix}`;
// src/i18n.ts
/**
* The app's own strings. A bundle cannot read the dashboard's catalogs (those
* belong to the host and change with it), so every locale the dashboard ships is
* bundled here and looked up against the host's active language.
*
* Lookup order: the exact locale (`pt`, `zh-CN`), then its base language, then
* English, then the key itself, so a missing translation shows English rather
* than nothing. `{{name}}` placeholders are filled from `vars`; one with no value
* is left as written. With a numeric `count`, the CLDR plural form of that
* locale is tried first (`result_count_one`, `_few`, `_many`, `_other`), the
* same key shape the dashboard's catalogs use.
*
* `t` reads the language at call time. The root component subscribes to the
* host's language changes (`useLanguageGeneration`), and its re-render reaches
* every child, so a language switch repaints the page without a reload.
*/
var CATALOGS = {
	bn: {
		api: { "client": {
			"proxy_challenge_reload": "অ্যাক্সেস প্রক্সি অনুরোধ ফিরিয়েছে। ট্যাব আবার লোড করুন।",
			"server_temporarily_unavailable_http_status": "সার্ভার পাওয়া যাচ্ছে না (HTTP {{status}})"
		} },
		apps: {
			"backend": {
				"restart_exhausted_message_one": "রিস্টার্ট {{count}} বার ব্যর্থ। {{app}} বন্ধ করে চালু করুন।",
				"restart_exhausted_message_other": "রিস্টার্ট {{count}} বার ব্যর্থ। {{app}} বন্ধ করে চালু করুন।",
				"restart_exhausted_title": "{{app}} পুনরায় চালু হতে পারছে না"
			},
			"devFleet": { "manifest": {
				"display_name": "Dev Fleet",
				"page_label": "Dev Fleet"
			} }
		},
		pages: /* @__PURE__ */ JSON.parse("{\"devFleetPage\":{\"applies_the_last_pull_build_the_dashboard_will_b\":\"শেষ Pull+Build প্রয়োগ করে। পাতা আবার যুক্ত হয়।\",\"backend_unavailable\":\"ব্যাকএন্ড উপলব্ধ নয়\",\"branch\":\"ব্রাঞ্চ:\",\"build_finished_restarting_gateway\":\"বিল্ড হয়েছে। রিস্টার্ট…\",\"build_pending\":\"বিল্ড বাকি\",\"build_pending_restart_gateway_to_apply_kirocrew\":\"প্রয়োগে গেটওয়ে রিস্টার্ট করুন\",\"building\":\"বিল্ড হচ্ছে…\",\"built_but_pods_cannot_run_on_this_host_preview_i\":\"বিল্ড হয়েছে; এখানে pod চলে না\",\"cancel\":\"বাতিল করুন\",\"cancel_staged_cutover\":\"স্টেজ করা কাটওভার বাতিল করো\",\"cancel_staged_cutover_2\":\"স্টেজ করা কাটওভার বাতিল করবে?\",\"cannot_remove_the_main_worktree\":\"main worktree সরানো যাবে না\",\"cannot_resolve_worktree_path_for_name\":\"{{name}}-এর পথ নেই\",\"close\":\"বন্ধ করুন\",\"closed_has_unmerged_commits\":\"বন্ধ, কমিট main-এ নেই\",\"closed_pr_not_on_main_hint\":\"বন্ধ, মার্জ নয়: সরালে চিরতরে মুছবে।\",\"collapse\":\"সংকুচিত করো\",\"commits\":\"কমিট:\",\"commits_behind_main_2_one\":\"main থেকে {{count}}টি কমিট পিছিয়ে\",\"commits_behind_main_2_other\":\"main থেকে {{count}}টি কমিট পিছিয়ে\",\"confirm\":\"নিশ্চিত করো\",\"conflicts_aborted\":\"কনফ্লিক্ট — বাতিল করা হয়েছে\",\"create_release_worktree\":\"সর্বশেষ স্টেবল ওয়ার্কট্রি\",\"created_recently\":\"সম্প্রতি তৈরি\",\"current_step\":\"বর্তমান ধাপ\",\"cutover_staged_run_cmd_to_finish_or_cancel\":\"`{{cmd}}`-এর পরে লাইভ, বা মেনুতে বাতিল\",\"cutover_staged_run_the_restart_command_to_finish\":\"`{{cmd}}`-এর পরে লাইভ\",\"delete_anyway\":\"তবুও মুছে ফেলো\",\"design_docs\":\"ডিজাইন ডক:\",\"dev_fleet\":\"ডেভ ফ্লিট\",\"discard_untracked_files\":\"{{count}}টি আনট্র্যাকড ফাইলও মুছবে: {{files}}\",\"discovery_error\":\"ডিসকভারি ত্রুটি\",\"disk\":\"ডিস্ক:\",\"disk_usage_unavailable\":\"ডিস্ক ব্যবহার অনুপলব্ধ\",\"disk_worktrees\":\"ডিস্ক (worktrees)\",\"dismiss\":\"খারিজ করুন\",\"dismiss_sync_status\":\"সিঙ্ক স্ট্যাটাস খারিজ করুন\",\"empty_worktree_cannot_be_undone\":\"খালি। ফেরানো যাবে না।\",\"expand\":\"প্রসারিত করো\",\"failed\":\"ব্যর্থ\",\"failed_to_load_logs\":\"লগ লোড করা যায়নি\",\"fetches_latest_main_and_replays_refused_if_dirty\":\"সর্বশেষ main-এ আবার চালায়। দ্বন্দ্বে থামে।\",\"filter_worktrees\":\"worktree ফিল্টার করুন…\",\"filter_worktrees_2\":\"worktree ফিল্টার করুন\",\"finished\":\"সম্পন্ন\",\"force_remove\":\"{{name}} জোরপূর্বক সরান\",\"force_remove_confirm_desc_one\":\"{{count}}টি ওয়ার্কট্রির মার্জ না হওয়া কাজ মুছবে। ফেরানো যাবে না।\",\"force_remove_confirm_desc_other\":\"{{count}}টি ওয়ার্কট্রির মার্জ না হওয়া কাজ মুছবে। ফেরানো যাবে না।\",\"force_remove_confirm_title\":\"জোরপূর্বক worktree সরাবেন?\",\"force_remove_warning\":\"সরালে মার্জ না হওয়া কাজ চিরতরে মুছবে।\",\"gateway_did_not_come_back_within_60s_reload_the\":\"60 s-এ গেটওয়ে ফেরেনি। পাতা আবার লোড করুন।\",\"gateway_restarted_mid_sync_run_lost_check_git_st\":\"সিঙ্কের মাঝে গেটওয়ে রিস্টার্ট। Pull+Build আবার চালান।\",\"git_status_failed\":\"git status ব্যর্থ\",\"has_unmerged_work_removing_deletes_permanently\":\"মার্জ না হওয়া কাজ আছে: সরালে মুছবে।\",\"hide_legacy_worktrees\":\"{{n}}টি লিগ্যাসি worktree লুকাও\",\"hide_logs\":\"লগ লুকাও\",\"issues\":\"ইস্যু:\",\"keep_cutover\":\"কাটওভার রাখো\",\"keeps_name_the_live_target_and_discards_the_stag\":\"“{{name}}” লাইভ থাকবে; “{{staged}}”-এ বদল বাতিল।\",\"keeps_the_live_checkout_the_live_target_and_disc\":\"{{staged}}-এ বদল বাতিল করে\",\"keeps_this_checkout_the_live_target_and_discards\":\"“{{staged}}”-এ বদল বাতিল করে\",\"kept\":\"রাখা হয়েছে\",\"kept_discard_untracked_hint\":\"স্ক্র্যাচ সারি বাছলে তার ফাইল মুছবে।\",\"kept_force_hint\":\"জোর করতে বাছুন: মার্জ না হওয়া কাজ মুছবে।\",\"legacy_worktrees_hidden_show\":\"{{n}}টি লিগ্যাসি worktree লুকানো আছে · দেখাও\",\"live\":\"লাইভ\",\"live_checkout_changed_to_name\":\"এখন লাইভ: “{{name}}”\",\"live_state_unknown\":\"লাইভ অবস্থা পাওয়া যায়নি\",\"live_state_unknown_help\":\"লাইভ চেকআউট অজানা। লাইভ করার আগে জিজ্ঞেস করুন।\",\"live_unverified\":\"লাইভ?\",\"load_pod_logs\":\"pod-এর লগ লোড করো\",\"loading\":\"লোড হচ্ছে…\",\"log\":\"লগ ▴\",\"log_2\":\"লগ ▾\",\"main\":\"· main\",\"make_live\":\"লাইভ করো\",\"make_live_failed\":\"লাইভ করা যায়নি\",\"make_name_live\":\"“{{name}}”-কে লাইভ করবে?\",\"make_live_runs_path\":\"পরের শুরুতে {{path}} চলবে।\",\"marked_live_but_this_install_cant_confirm_it\":\"প্যাকেজ ইনস্টল: নিশ্চিত নয়\",\"more_actions\":\"আরও অ্যাকশন\",\"no_candidates_found\":\"কোনো সম্ভাব্য আইটেম পাওয়া যায়নি।\",\"no_checkout_found\":\"কোনো {{productName}} চেকআউট পাওয়া যায়নি\",\"no_commits_stale\":\"কোনো কমিট নেই, পুরোনো\",\"no_venv_ui_build_yet_provision_builds_this_workt\":\"বিল্ড হয়নি: প্রভিশন বিল্ড করবে\",\"no_worktrees_found\":\"কোনো worktree পাওয়া যায়নি\",\"nothing_selected\":\"কিছু নির্বাচন করা হয়নি\",\"nothing_to_prune\":\"ছাঁটাই করার কিছু নেই\",\"nothing_under_the_worktrees_root_yet\":\"এখনো কোনো ওয়ার্কট্রি নেই\",\"open\":\"খোলো\",\"orphan_pods_label\":\"অনাথ পড হোম: {{value}}\",\"parked_on_branch\":\"{{branch}}-এ থেমে আছে\",\"pending\":\"অপেক্ষমাণ\",\"pod_cpu\":\"CPU: {{value}}\",\"pod_cpu_usage\":\"পড CPU ব্যবহার\",\"pod_home_disk\":\"পড-হোম ডিস্ক: {{value}}\",\"pod_home_size\":\"পড হোম: {{value}}\",\"pod_homes_left_on_disk_with_no_live_pod\":\"pod ছাড়া pod হোম\",\"pod_memory\":\"মেমরি: {{value}}\",\"pod_memory_of_ceiling\":\"মেমরি ব্যবহার / সীমা\",\"pod_running_on\":\"Pod: চলছে, পোর্ট :\",\"pod_start_failed\":\"pod শুরু করা যায়নি\",\"pod_task_chip_one\":\"{{n}}টি টাস্ক\",\"pod_task_chip_other\":\"{{n}}টি টাস্ক\",\"pod_task_count\":\"pod টাস্ক\",\"pod_tasks\":\"টাস্ক: {{value}}\",\"pod_up_name\":\"pod চালু: {{name}}\",\"pods_are_unavailable_on_this_host\":\"এখানে pod নেই\",\"pr\":\"PR:\",\"pr_closed_but_branch_has_newer_commits\":\"বন্ধ, নতুন কমিট\",\"pr_closed_but_verification_unavailable_retry\":\"PR বন্ধ, যাচাই হয়নি: আবার চেষ্টা\",\"pr_closed_not_on_main\":\"PR বন্ধ — main-এ নেই\",\"pr_closed_uncommitted_changes\":\"PR বন্ধ — কমিট না করা পরিবর্তন\",\"pr_merged\":\"PR মার্জ হয়েছে\",\"pr_merged_but_new_commits_pushed_after_merge\":\"মার্জ, তারপর নতুন কমিট\",\"pr_merged_but_verification_unavailable_retry\":\"PR মার্জ, যাচাই হয়নি: আবার চেষ্টা\",\"pr_merged_safe_to_remove_runs_git_worktree_remov\":\"PR মার্জ: সরানো নিরাপদ। ফেরানো যাবে না।\",\"pr_merged_uncommitted_changes\":\"PR মার্জ হয়েছে, কমিট না করা পরিবর্তন আছে\",\"pr_open_or_unmerged_commits\":\"PR খোলা আছে বা মার্জ না হওয়া কমিট আছে\",\"pr_state_closed\":\"বন্ধ\",\"pr_state_merged\":\"মার্জ হয়েছে\",\"pr_state_open\":\"খোলা\",\"protected_worktree\":\"সুরক্ষিত: main বা লাইভ\",\"provision\":\"প্রভিশন করুন\",\"provision_failed\":\"প্রভিশন ব্যর্থ\",\"provision_failed_exit_code\":\"প্রভিশন ব্যর্থ (exit {{code}})\",\"provision_failed_status\":\"প্রভিশন ব্যর্থ ({{status}})\",\"provision_failed_to_start\":\"প্রভিশন শুরু করা যায়নি\",\"provision_polling_timed_out_check_pod_logs\":\"প্রভিশনের সময় শেষ। pod লগ দেখুন।\",\"provision_timed_out\":\"প্রভিশন টাইমআউট হয়েছে\",\"provisioned\":\"প্রভিশন করা হয়েছে\",\"provisioning\":\"প্রভিশন চলছে\",\"prune_complete\":\"ছাঁটাই সম্পূর্ণ\",\"prune_failed_count_one\":\"ছাঁটাই: {{count}}টি ব্যর্থ\",\"prune_failed_count_other\":\"ছাঁটাই: {{count}}টি ব্যর্থ\",\"prune_failed_to_start\":\"ছাঁটাই শুরু করা যায়নি\",\"prune_merged\":\"মার্জ হওয়াগুলো ছাঁটাই করো\",\"prune_preview_failed\":\"ছাঁটাইয়ের প্রিভিউ ব্যর্থ\",\"prune_worktrees\":\"worktree ছাঁটাই করুন\",\"pruned_worktrees_one\":\"{{count}}টি worktree ছাঁটাই করা হয়েছে\",\"pruned_worktrees_other\":\"{{count}}টি worktree ছাঁটাই করা হয়েছে\",\"pruned_worktrees_some_failed_one\":\"{{count}}টি worktree ছাঁটাই করা হয়েছে ({{failed}}টি ব্যর্থ)\",\"pruned_worktrees_some_failed_other\":\"{{count}}টি worktree ছাঁটাই করা হয়েছে ({{failed}}টি ব্যর্থ)\",\"pruning_worktrees\":\"worktree ছাঁটাই করা হচ্ছে\",\"pull_build_2\":\"পুল+বিল্ড\",\"pull_build_failed\":\"পুল+বিল্ড ব্যর্থ হয়েছে\",\"pull_build_failed_exit_code_detail\":\"পুল+বিল্ড ব্যর্থ (exit {{code}}): {{detail}}\",\"pull_build_failed_to_start\":\"পুল+বিল্ড শুরু করা যায়নি\",\"pull_build_main\":\"main পুল + বিল্ড করুন\",\"pulls_main_and_rebuilds_6_min_does_not_restart\":\"main টেনে বিল্ড (~6 মিনিট)। রিস্টার্ট নয়।\",\"pulls_main_rebuilds_then_restarts_keep_page_open\":\"main টেনে বিল্ড (~6 মিনিট), তারপর রিস্টার্ট।\",\"purpose\":\"উদ্দেশ্য:\",\"qa_pod_is_running_but_failing_its_health_check\":\"চলছে, হেলথ চেক ব্যর্থ\",\"qa_pod_is_running_click_open_to_use_it\":\"চলছে: ব্যবহারে খুলুন\",\"qa_video\":\"QA + ভিডিও\",\"rebase\":\"Rebase\",\"rebase_conflicts\":\"রিবেস কনফ্লিক্ট\",\"rebase_failed\":\"রিবেস ব্যর্থ\",\"rebase_name\":\"“{{name}}” রিবেস করবে?\",\"rebase_onto_main\":\"বেস ব্রাঞ্চের উপর রিবেস করো\",\"rebased_head\":\"রিবেস হয়েছে (HEAD {{head}})\",\"refresh\":\"রিফ্রেশ\",\"refresh_fleet\":\"ফ্লিট রিফ্রেশ করুন\",\"remove\":\"সরান\",\"remove_closed_pr\":\"সরান (বন্ধ PR)\",\"remove_name\":\"“{{name}}” সরিয়ে ফেলবে?\",\"remove_selected\":\"নির্বাচিতগুলো সরান\",\"removed\":\"সরানো হয়েছে\",\"removed_name\":\"{{name}} সরিয়ে ফেলা হয়েছে\",\"removes_worktrees_and_stops_pods_cannot_be_undon\":\"worktree সরিয়ে দেয় এবং pod বন্ধ করে দেয়। এটি ফেরানো যাবে না।\",\"removing\":\"সরানো হচ্ছে\",\"repoint_the_live_gateway_at_this_worktree_restar\":\"লাইভ গেটওয়ে এখান থেকে চালান (রিস্টার্ট)\",\"repoint_the_live_gateway_back_at_main_restarts_t\":\"লাইভ গেটওয়ে main থেকে চালান (রিস্টার্ট)\",\"restart\":\"রিস্টার্ট\",\"restart_failed\":\"রিস্টার্ট ব্যর্থ\",\"restart_waits_for_removal\":\"একটি সরানো চলছে। পরে চেষ্টা করুন।\",\"restart_gateway\":\"গেটওয়ে রিস্টার্ট করুন\",\"restart_gateway_2\":\"গেটওয়ে রিস্টার্ট করবে?\",\"restart_gateway_to_apply_the_new_build\":\"প্রয়োগে রিস্টার্ট করুন\",\"restart_pending\":\"রিস্টার্ট বাকি\",\"restart_pod\":\"pod রিস্টার্ট করো\",\"restarted_name\":\"{{name}} রিস্টার্ট হয়েছে\",\"restarting_completes_the_pending_cutover_boots\":\"“{{staged}}”-এ রিস্টার্ট, বর্তমান চেকআউটে নয়।\",\"restarting_reconnecting\":\"রিস্টার্ট হচ্ছে — আবার কানেক্ট হচ্ছে…\",\"rows_count_one\":\"{{n}}টি সারি\",\"rows_count_other\":\"{{n}}টি সারি\",\"rows_filtered_count_one\":\"{{shown}} / {{n}}টি সারি\",\"rows_filtered_count_other\":\"{{shown}} / {{n}}টি সারি\",\"scanning_merged\":\"মার্জ হওয়াগুলো স্ক্যান করা হচ্ছে…\",\"select\":\"{{name}} নির্বাচন করো\",\"sort_behind\":\"সাজান: পিছিয়ে\",\"sort_name\":\"সাজান: নাম\",\"sort_recent\":\"সাজান: সাম্প্রতিক\",\"sort_status\":\"সাজান: স্ট্যাটাস\",\"sort_worktrees\":\"worktree সাজান\",\"stages_name_as_the_live_target_to_finish_the_undo\":\"`{{cmd}}` চালানোর পরে “{{name}}” চলবে।\",\"stages_the_code_behind_the_live_dashboard_manual\":\"`{{cmd}}`-এর পরে লাইভ। বিল্ড করা ওয়ার্কট্রি লাগবে।\",\"start\":\"শুরু করো\",\"starting\":\"শুরু হচ্ছে…\",\"starting_pod_for_name_can_take_1_min\":\"{{name}} শুরু হচ্ছে… (~1 মিনিট)\",\"stop_pod\":\"pod বন্ধ করো\",\"stopped_name\":\"{{name}} বন্ধ করা হয়েছে\",\"stopping_pod\":\"পড থামানো হচ্ছে\",\"swaps_the_code_behind_the_live_dashboard_to_this\":\"এই ওয়ার্কট্রিতে গেটওয়ে রিস্টার্ট করে। বিল্ড লাগবে।\",\"switches_the_live_dashboard_back_to_name_and_restarts\":\"“{{name}}”-এ গেটওয়ে রিস্টার্ট করে।\",\"sync_progress\":\"সিঙ্ক অগ্রগতি\",\"synced\":\"সিঙ্ক হয়েছে\",\"synced_restart_gateway_to_apply_the_new_build\":\"সিঙ্ক হয়েছে। প্রয়োগে রিস্টার্ট করুন।\",\"syncing\":\"সিঙ্ক হচ্ছে\",\"the_live_gateway_on_this_port_runs_from_this_che\":\"লাইভ গেটওয়ে এখান থেকে চলে\",\"the_primary_checkout_is_on_branch_not_base\":\"{{branch}}-এ, {{base}}-এ নয়: Pull+Build প্রত্যাখ্যাত\",\"the_primary_checkout_this_fleet_is_discovered_fr\":\"মূল চেকআউট\",\"tickets\":\"টিকিট:\",\"toggle_log\":\"লগ দেখান/লুকান\",\"toggle_provision_log\":\"প্রভিশন লগ দেখান/লুকান\",\"token_mint_failed\":\"টোকেন তৈরি করা যায়নি\",\"total_disk_used_by_running_pod_homes\":\"pod হোমের ডিস্ক\",\"uncommitted_changes\":\"কমিট না করা পরিবর্তন\",\"undo_make_live_failed\":\"ড্যাশবোর্ডকে আগের সংস্করণে ফেরানো যায়নি\",\"restore_installed_build\":\"ইনস্টল করা বিল্ড পুনরুদ্ধার করো\",\"live_target_pinned_notice\":\"ড্যাশবোর্ড ওয়ার্কট্রি থেকে চলছে, ইনস্টল করা বিল্ড থেকে নয়।\",\"restore_installed_build_confirm_restart\":\"ইনস্টল করা বিল্ডে ড্যাশবোর্ড রিস্টার্ট হবে। ওয়ার্কট্রি থাকবে।\",\"restore_installed_build_confirm_clear\":\"“লাইভ করো” প্রস্তুত ছিল, চলেনি; তাই কিছু রিস্টার্ট হবে না।\",\"restore_installed_build_confirm_manual\":\"শেষ করতে ওয়ার্কট্রি ফোল্ডারের বাইরে টার্মিনালে {{cmd}} চালান।\",\"restore_installed_build_failed\":\"ইনস্টল করা বিল্ড ফেরানো যায়নি\",\"restore_installed_build_stop_worktree\":\"ওয়ার্কট্রি ব্যবহার বন্ধ করুন\",\"restore_installed_restart_pending\":\"ওয়ার্কট্রি এখনও চলছে। শেষ করতে ওয়ার্কট্রি ফোল্ডারের বাইরে {{cmd}} চালান।\",\"undo_to_name\":\"{{name}}-এ ফিরুন\",\"up_to_date_with_main\":\"main-এর সঙ্গে হালনাগাদ\",\"verifying\":\"যাচাই করা হচ্ছে\",\"waiting_for_the_new_gateway_process_the_page_rel\":\"ফিরলে পাতা আবার লোড হবে।\",\"worktrees_created_under_a_previous_repository_na\":\"পুরোনো রেপো নামে তৈরি\",\"add_host\":\"হোস্ট যোগ করো\",\"add_host_failed\":\"হোস্ট যোগ করা যায়নি\",\"api_key\":\"API কী\",\"api_key_removed\":\"API কী সরানো হয়েছে\",\"api_key_saved\":\"একটি কী সংরক্ষিত আছে।\",\"aws_profile\":\"AWS প্রোফাইল\",\"branches\":\"ব্রাঞ্চ\",\"host_kind\":\"হোস্টের ধরন\",\"host_online\":\"অনলাইন\",\"host_starting\":\"চালু হচ্ছে\",\"hosts\":\"হোস্ট\",\"hosts_unavailable\":\"হোস্ট পড়া যায়নি\",\"no_aws_profiles\":\"কোনো AWS প্রোফাইল নিবন্ধিত নয়\",\"no_branch_matches\":\"মিল নেই\",\"no_output_yet\":\"(এখনো কোনো আউটপুট নেই)\",\"no_pod_running\":\"কোনো pod চলছে না।\",\"pod_sign_in\":\"pod সাইন-ইন\",\"pods_on_host\":\"{{host}}-এ pod\",\"pods_on_this_computer\":\"এই কম্পিউটারে pod\",\"pr_state_draft\":\"খসড়া\",\"region\":\"অঞ্চল\",\"remove_host_desc\":\"মেশিন ও তার সব কিছু মোছে। ফেরানো যাবে না।\",\"remove_host_failed\":\"হোস্ট সরানো যায়নি\",\"remove_host_name\":\"হোস্ট {{name}} সরাও\",\"remove_key\":\"কী সরাও\",\"replace_key\":\"কী বদলাও\",\"save\":\"সংরক্ষণ করো\",\"set_up\":\"সেট আপ করো\",\"sign_in_api_key\":\"Kiro API কী\",\"sign_in_failed\":\"pod সাইন-ইন সংরক্ষণ করা যায়নি\",\"sign_in_help\":\"Kiro Crew কী রাখে; আর কখনো দেখানো হয় না।\",\"sign_in_host\":\"এই কম্পিউটারের সাইন-ইন\",\"sign_in_saved\":\"pod সাইন-ইন সংরক্ষিত\",\"sign_in_unavailable\":\"pod সাইন-ইন পড়া যায়নি\",\"size\":\"আকার\",\"stage_merged\":\"মার্জ হয়েছে\",\"stage_not_built\":\"বিল্ড হয়নি\",\"stage_ready\":\"প্রস্তুত\",\"stage_ready_hint\":\"বিল্ড হয়েছে: pod চালু করুন\",\"stage_running\":\"চলছে\",\"stage_unhealthy\":\"সমস্যা\",\"start_pod\":\"pod চালু করো\",\"this_computer\":\"এই কম্পিউটার\",\"host_pods_one\":\"{{n}}টি pod\",\"host_pods_other\":\"{{n}}টি pod\",\"sync_timed_out\":\"30 মিনিট পরে সময় শেষ\",\"prune_not_processed\":\"প্রক্রিয়া হয়নি\",\"logs_empty\":\"(খালি)\",\"notes\":\"নোট\",\"pr_number_state\":\"#{{number}} {{state}}\",\"notes_count_one\":\"{{n}}টি নোট\",\"notes_count_other\":\"{{n}}টি নোট\",\"host_cancelled\":\"বাতিল\",\"host_failed\":\"ব্যর্থ\",\"host_label\":\"নাম (ঐচ্ছিক)\",\"host_launch_started\":\"লঞ্চ শুরু (~10 মিনিট)\",\"host_limit_reached\":\"হোস্ট সীমা পূর্ণ। আগে একটি সরান।\",\"host_needs_sign_in\":\"আপনার সাইন ইনের অপেক্ষায়\",\"host_removed_when\":\"{{when}} সরানো হবে\",\"host_removing\":\"{{name}} সরানো হচ্ছে\",\"host_stopped\":\"বন্ধ\",\"hosts_need_newer\":\"হোস্টের জন্য নতুন Kiro Crew লাগবে\",\"hosts_not_approved\":\"Apps-এ Dev Fleet-এর নতুন অ্যাক্সেস অনুমোদন করুন।\",\"lifetime_hours\":\"আয়ু (ঘণ্টা)\",\"profile_registered\":\"প্রোফাইল {{name}} নিবন্ধিত হয়েছে\",\"profiles_cannot_list\":\"প্রোফাইলে AWS CLI v2 লাগবে\",\"profiles_unavailable\":\"AWS প্রোফাইল পড়া যায়নি\",\"region_placeholder\":\"প্রোফাইলের অঞ্চল\",\"register_profile_failed\":\"প্রোফাইল নিবন্ধন করা যায়নি\",\"remove_host\":\"মেশিন মুছুন\",\"sign_in_needs_newer\":\"নতুন Kiro Crew লাগবে\",\"sign_in_not_approved\":\"Apps-এ Dev Fleet-এর নতুন অ্যাক্সেস অনুমোদন করুন।\",\"step_connect\":\"সংযোগ হচ্ছে\",\"step_preflight\":\"পরীক্ষা হচ্ছে\",\"step_provision\":\"প্রস্তুত হচ্ছে\",\"step_signin\":\"সাইন ইন হচ্ছে\",\"host_up_unsigned\":\"চালু, সাইন ইন নেই\",\"host_sign_in_with_key\":\"API কী দিয়ে সাইন ইন\",\"pod_open_forward\":\"{{name}} {{host}}-এ খোলা (2 h লিংক)\",\"pod_starting_on_host\":\"{{host}}-এ {{name}} শুরু ({{commit}})\",\"pod_dirty_not_shipped\":\"{{name}}-এর কমিট না করা বদল পাঠানো হয়নি\",\"remote_phase\":\"{{host}}-এ: {{phase}}\",\"remote_failed\":\"pod চালু হয়নি।\",\"host_removing_state\":\"সরানো হচ্ছে\",\"host_removal_failed\":\"সরানো ব্যর্থ\",\"host_removal_retry\":\"চেষ্টা: {{n}}\",\"host_pods_of_max\":\"{{max}}-এর মধ্যে {{n}} পড\",\"host_pod_limit\":\"হোস্ট পূর্ণ ({{n}} / {{max}} pod)\",\"remote_link_open\":\"লিংক খোলা, {{when}} বন্ধ হবে\",\"close_link\":\"লিংক বন্ধ করুন\",\"link_closed\":\"{{name}}-এর লিংক বন্ধ\",\"host_not_ready_note\":\"{{host}} এখনো অনলাইন নয়।\",\"pods_limits_not_enforced\":\"pod সীমা নেই\",\"pods_unreadable\":\"pod পড়া যায়নি: {{reason}}\",\"host_pods_unknown\":\"পড অজানা\",\"machine_name\":\"মেশিনের নাম\",\"machine_name_after\":\"{{prefix}}-এর পরে মেশিনের নাম\",\"machine_name_rule\":\"{{prefix}}-এর পরে, সর্বোচ্চ {{max}} অক্ষর\",\"machine_name_none_fits\":\"এই লেনে কোনো নাম মানায় না\",\"host_failed_note\":\"{{host}} ব্যর্থ। সাইডবারে সরান।\",\"pod_process_died\":\"প্রসেস বন্ধ হয়ে গেছে\",\"pod_process_died_hint\":\"ক্র্যাশ বা বন্ধ। pod চালু করো আবার চালায়।\",\"host_code_help\":\"সাইন-ইন পাতায় এই কোড দিন।\",\"host_code_open\":\"সাইন-ইন পাতা খুলুন\",\"host_code_new\":\"নতুন কোড দেখান\",\"host_code_signed_in\":\"আগেই সাইন ইন।\",\"host_code_not_waiting\":\"কোনো সাইন-ইন বাকি নেই।\",\"host_code_unreadable\":\"কোনো কোড আসেনি।\",\"host_code_settings\":\"Remote Crew সেটিংস\",\"host_sign_in_legend\":\"Kiro-তে সাইন ইন করুন\",\"host_sign_in_with_code\":\"কোড দিয়ে সাইন ইন\",\"host_sign_in_skip\":\"সাইন আউট রাখুন\",\"no_aws_profiles_anywhere\":\"কোনো AWS প্রোফাইল নেই। আগে aws configure চালান।\",\"pod_state_unknown\":\"অবস্থা অজানা\",\"pod_state_unknown_hint\":\"pod পড়া যায়নি\",\"sign_in_in_effect\":\"চালু আছে\",\"sign_in_key_works\":\"কাজ করে\",\"sign_in_key_missing\":\"কী নেই\",\"sign_in_host_works\":\"কাজ করে\",\"sign_in_host_needs\":\"সাইন ইন ও প্রিভিউ লাগবে\",\"new_pod_from_source\":\"সোর্স থেকে নতুন পড\",\"source_help\":\"{{host}}-এ চালু হয়।\",\"source_search\":\"ব্রাঞ্চ, #PR বা কমিট\",\"source_choose\":\"সোর্স\",\"source_use_typed\":\"{{text}} ব্যবহার করুন\",\"source_group_channels\":\"চ্যানেল\",\"source_group_insider\":\"Insider ভার্সন\",\"source_group_stable\":\"স্টেবল ভার্সন\",\"source_group_lts\":\"LTS ভার্সন\",\"source_group_configured\":\"কনফিগার করা চ্যানেল\",\"source_group_prs\":\"খোলা পুল রিকোয়েস্ট\",\"source_group_branches\":\"ব্রাঞ্চ\",\"source_main_sub\":\"সর্বশেষ কমিট, {{commit}}\",\"source_nightly_sub\":\"{{commit}}-এ main, বিল্ড {{built}}\",\"source_newest\":\"সর্বশেষ: {{version}}\",\"source_channel_pinned\":\"{{label}}: পিন করা কমিট\",\"source_channel_empty\":\"কোনো ভার্সন তালিকায় নেই\",\"source_channel_skipped\":\"চ্যানেল বাদ: {{reason}}\",\"source_owner_only_remote\":\"শুধু মালিক (রিমোট {{remote}})\",\"source_pr_by\":\"{{author}}-এর\",\"source_fork\":\"ফর্ক\",\"source_fork_confirm\":\"{{author}}-এর ফর্ক #{{number}} ({{commit}}) আপনার হয়ে চলবে। তবু শুরু করুন।\",\"source_fork_no_head\":\"#{{number}}-এর হেড কমিট পড়া যায়নি, তাই এটি শুরু করা যাবে না।\",\"source_more_rows\":\"আরও {{n}}: ছাঁকতে টাইপ করুন\",\"source_older\":\"পুরোনো: ভার্সন টাইপ করুন, যেমন stable:0.9.0\",\"source_no_gh\":\"PR দেখতে gh-এ সাইন ইন করুন\",\"source_reset_needed\":\"Windows পড রিস্টার্ট হয় না। আপডেট করলে এর ডেটা মুছে যাবে।\",\"source_reset_go\":\"ডেটা মুছে রিস্টার্ট করুন\",\"source_list_failed\":\"উৎস তালিকা পাওয়া যায়নি\",\"source_stop_after\":\"এর পরে থামুন\",\"source_stop_worktree\":\"শুধু worktree\",\"source_stop_build\":\"বিল্ড করুন, চালু করবেন না\",\"source_stop_start\":\"বিল্ড করে চালু করুন\",\"source_remote_builds\":\"{{host}} বিল্ড করে\",\"source_existing\":\"{{name}} আপডেট, শুধু ফাস্ট-ফরওয়ার্ড\",\"source_build_note\":\"প্রকাশিত বিল্ড নয়\",\"source_start\":\"বিল্ড করে চালু করুন\",\"source_build\":\"বিল্ড করুন\",\"source_make_worktree\":\"worktree তৈরি করুন\",\"source_update_rebuild\":\"আপডেট করে আবার বিল্ড করুন\",\"source_start_failed\":\"শুরু করা যায়নি\",\"source_steps\":\"ধাপ\",\"source_job_head\":\"{{host}}-এ {{source}}\",\"source_step_resolve\":\"কমিট খুঁজুন\",\"source_step_fetch\":\"ফেচ করুন\",\"source_step_worktree\":\"worktree\",\"source_step_build\":\"বিল্ড\",\"source_step_start\":\"পড চালু করুন\",\"source_state_pending\":\"অপেক্ষমাণ\",\"source_state_active\":\"চলছে\",\"source_state_done\":\"সম্পন্ন\",\"source_state_skipped\":\"বাদ দেওয়া হয়েছে\",\"source_state_failed\":\"ব্যর্থ\",\"source_done_up\":\"পড {{name}} চালু আছে।\",\"source_done_stopped\":\"{{name}} প্রস্তুত, চালু হয়নি\",\"source_ended_ok\":\"{{name}} প্রস্তুত\",\"source_moved\":\"{{name}} সরেছে: {{at}} → {{now}}\",\"source_pull_rebuild\":\"পুল করে আবার বিল্ড করুন\",\"sign_in_host_login\":\"এই কম্পিউটারের Kiro Crew সাইন-ইন\",\"sign_in_reason_locked\":\"এই বিল্ডে লক\",\"sign_in_reason_not_signed_in\":\"এই কম্পিউটারে সাইন ইন করুন\",\"sign_in_reason_no_lend\":\"Apps-এ অনুমোদন করুন\",\"sign_in_reason_not_allowed\":\"চালু করতে সংরক্ষণ করুন\",\"sign_in_reason_unknown\":\"কাজ করছে না\",\"host_code_lapsed\":\"কোডের মেয়াদ শেষ\",\"host_code_left\":\"আর {{n}} সেকেন্ড\",\"host_code_ran_out\":\"কোডের মেয়াদ শেষ\",\"host_pod_key_sent\":\"pod কী পাঠানো\",\"host_pods_signed_in_too\":\"এর pod-ও সাইন ইন\",\"host_pods_not_signed_in\":\"এর pod সাইন ইন নয়\",\"pod_problem_locked\":\"সাইন আউট: এই বিল্ডে লক\",\"pod_problem_not_allowed\":\"সাইন আউট: pod সাইন-ইন বাছুন\",\"pod_problem_no_lend_grant\":\"সাইন আউট: Apps-এ অনুমোদন করুন\",\"pod_problem_no_host_gateway\":\"সাইন আউট: Kiro Crew চললে রিস্টার্ট করুন\",\"pod_problem_host_not_signed_in\":\"সাইন আউট: এই কম্পিউটারে সাইন ইন করুন\",\"sign_in_not_set_up\":\"সেট আপ করা হয়নি\",\"sign_in_old_host_on\":\"সেট আপ নয়: শুধু প্রিভিউ চালু থাকলে।\",\"sign_in_old_host_off\":\"সেট আপ নয়: নতুন pod সাইন আউট অবস্থায় চালু হয়।\",\"sign_in_open_apps\":\"Apps-এ Dev Fleet খুলুন\",\"sign_in_recheck\":\"আবার যাচাই করুন\",\"host_elapsed_min\":\"{{n}} মিনিট\",\"host_state_step\":\"{{state}}: {{step}}, {{elapsed}}\",\"host_state_step_only\":\"{{state}}: {{step}}\",\"reason_details\":\"বিস্তারিত\",\"remote_row_clean\":\"কিছুই বাকি থাকেনি\",\"remote_row_commit\":\"পাঠানো হয়েছে {{commit}}\",\"remote_row_dirty\":\"কমিট না করা বদল পাঠানো হয়নি\",\"remote_row_phase\":\"ধাপ: {{phase}}\",\"remote_stuck_job\":\"{{n}} মিনিট ধরে {{phase}}; হোস্টের কাজ থেমেছে।\",\"remote_stuck_phase\":\"{{n}} মিনিট ধরে {{phase}}, বদল নেই।\",\"remote_stuck_title\":\"pod আটকে থাকতে পারে\",\"pods_limits_tip\":\"এখানে systemd নেই: মেমরি, CPU ও টাস্ক সীমা বন্ধ, ক্র্যাশ করা pod বন্ধ থাকে।\",\"source_build_tip\":\"পরের ভার্সন ও সোর্স বিল্ড দেখায়, এবং এই কম্পিউটারের ইঞ্জিন ব্যবহার করে।\",\"host_removing_for\":\"সরানো হচ্ছে, {{n}} সে\",\"remote_job_gone\":\"হোস্টের কাজ শেষ হয়েছে।\",\"remote_phase_timed_out\":\"ধাপের সময় শেষ।\",\"remote_job_stopped\":\"হোস্টের কাজ থামানো হয়েছে।\",\"already_running\":\"আগেই চলছে\",\"already_stopped\":\"আগেই বন্ধ\",\"recorded_for_next_boot\":\"চালু রাখা হয়েছে; পরের চালুতে প্রযোজ্য\",\"already_gone\":\"আগেই সরানো হয়েছে\",\"provision_elsewhere\":\"অন্য কোথাও তৈরি হচ্ছে\",\"live_changed_elsewhere\":\"অন্য কোথাও বদলেছে\",\"add_host_billed\":\"আপনার অ্যাকাউন্টে বিল হওয়া মেশিন\",\"host_count_of_max\":\"{{max}}টির মধ্যে {{live}}টি\",\"removed_after_h\":\"{{hours}} ঘণ্টা পরে সরানো হবে\",\"hours_short\":\"{{n}} ঘ\",\"host_options\":\"বিকল্প\",\"profile_new\":\"নতুন\",\"pod_reading\":\"পড়া হচ্ছে\",\"pod_sign_in_host\":\"হোস্ট সাইন-ইন\",\"pod_sign_in_api_key\":\"API কী\",\"pod_sign_in_host_login\":\"এই কম্পিউটার\",\"pod_sign_in_none\":\"সাইন আউট\",\"host_nothing_created\":\"কিছু তৈরি হয়নি\",\"host_forget\":\"ভুলে যান\",\"host_forget_at\":\"ভুলে যান {{when}}\",\"host_may_remain\":\"এগুলোর খরচ এখনও হতে পারে।\",\"host_not_forgotten\":\"ভোলা হয়নি\",\"host_removal_next\":\"পরের {{when}}\",\"checkout_set_label\":\"checkout বাছুন\",\"host_removing_note\":\"{{host}} সরানো হচ্ছে।\",\"host_removal_failed_note\":\"{{host}} সরানো ব্যর্থ। Kiro Crew আবার চেষ্টা করবে।\",\"pod_host_removing\":\"হোস্ট সরানো হচ্ছে\",\"remote_sent\":\"{{size}} পাঠানো, {{s}} সে\",\"remote_sent_thin\":\"পাতলা প্যাক\",\"remote_sent_whole\":\"পুরো প্যাক\",\"remote_sent_nothing\":\"হোস্টে আগেই আছে\",\"remote_sent_public\":\"পাবলিক main থেকে\",\"remote_pack_whole\":\"পুরো পাঠানো: এখানে অবজেক্ট নেই।\",\"change\":\"বদলান\",\"checkout_path\":\"পথ\",\"checkout_env_override\":\"KIROCREW_DEVFLEET_REPO এটা বদলায়।\",\"checkout_own_risk\":\"Kiro Crew চালায়: Pull+Build এটা আবার বানায়।\",\"fetch_bases_offer\":\"আনুন, পরের বার কম পাঠান\",\"fetch_bases_what\":\"{{n}} সংস্করণ, ~{{mib}} MiB\",\"fetch_bases_on\":\"আগে আনা: চালু\",\"turn_off\":\"বন্ধ করুন\",\"nothing_sent\":\"কিছু পাঠানো হয়নি\",\"sent_size\":\"{{size}} পাঠানো\",\"rebuilding\":\"আবার তৈরি হচ্ছে\",\"new_machine\":\"নতুন মেশিন\",\"existing_machine\":\"বিদ্যমান মেশিন\",\"ssh_destination\":\"SSH ঠিকানা\",\"ssh_destination_placeholder\":\"উপনাম বা user@host\",\"ssh_port\":\"পোর্ট\",\"can_run_pods\":\"Pod চালাতে পারে\",\"cannot_run_pods\":\"Pod চালাতে পারে না\",\"run_in_terminal\":\"আপনার টার্মিনালে চালান\",\"copy\":\"কপি\",\"key_not_checked_details\":\"আপনার ssh কনফিগারেশন এই হোস্টের কী যাচাই করে না।\",\"not_ready\":\"প্রস্তুত নয়\",\"detach_host_name\":\"{{name}} আলাদা করুন\",\"detach_keeps\":\"আলাদা করলে মেশিন ও ফাইল থাকে।\",\"also_delete_pods_folder\":\"হোস্টের Pod ফোল্ডারও মুছুন\",\"detach\":\"আলাদা করুন\",\"host_detached\":\"{{name}} আলাদা হয়েছে\",\"host_other_app\":\"অন্য অ্যাপের জন্য যুক্ত\",\"attach_user_tip\":\"SSH ব্যবহারকারীর অপেক্ষা\",\"pod_sign_in_differs_tip\":\"Pod-এর জন্য {{mode}} ঠিক করা\",\"key_remove_pending\":\"কী সরানো বাকি\",\"key_acknowledge\":\"একে কী নিতে দিন\",\"owner_must_read\":\"মেশিনের মালিককে এটি নিশ্চিত করতে হবে:\",\"provider\":\"প্রদানকারী\",\"billed_for\":\"বিল: {{what}}\",\"size_vcpu\":\"{{n}} vCPU\",\"size_gb\":\"{{n}} GB\",\"inferred_not_fetched\":\"আপনি বেছে না নেওয়া পর্যন্ত কিছু আনা বা বদলানো হয় না।\",\"not_fetched\":\"আনা হয়নি\",\"host_attached\":\"মেশিন যুক্ত হয়েছে\",\"host_attached_no_pods\":\"মেশিন যুক্ত হয়েছে, তবে এখনও pod চালাতে পারে না\",\"detach_stops_pods_one\":\"সেখানে এর pod থামানো হবে।\",\"detach_stops_pods_other\":\"সেখানে এর {{count}}টি pod থামানো হবে।\",\"host_failed_still_bills\":\"মেশিনটি সরানো পর্যন্ত চলছে ও খরচ হচ্ছে\",\"host_not_listed\":\"এই host এখন তালিকায় নেই।\"},\"coreNotices\":{\"attach_notice\":\"সেখানের pod {{user}} হিসেবে চলে এবং সেই ব্যবহারকারীর ফাইল পড়তে ও বদলাতে পারে।\",\"attach_key_notice\":\"সেখানের pod {{user}} হিসেবে চলে, সেই ব্যবহারকারীর ফাইল পড়তে ও বদলাতে পারে, এবং pod-এর Kiro API কী পায়।\"}}")
	},
	de: {
		api: { "client": {
			"proxy_challenge_reload": "Der Zugangsproxy hat abgelehnt. Tab neu laden.",
			"server_temporarily_unavailable_http_status": "Server nicht erreichbar (HTTP {{status}})"
		} },
		apps: {
			"backend": {
				"restart_exhausted_message_one": "Neustart {{count}}-mal fehlgeschlagen. {{app}} aus- und einschalten.",
				"restart_exhausted_message_other": "Neustart {{count}}-mal fehlgeschlagen. {{app}} aus- und einschalten.",
				"restart_exhausted_title": "{{app}} kann nicht neu gestartet werden"
			},
			"devFleet": { "manifest": {
				"display_name": "Dev Fleet",
				"page_label": "Dev Fleet"
			} }
		},
		pages: /* @__PURE__ */ JSON.parse("{\"devFleetPage\":{\"applies_the_last_pull_build_the_dashboard_will_b\":\"Wendet das letzte Pull+Build an. Die Seite verbindet neu.\",\"backend_unavailable\":\"Backend nicht verfügbar\",\"branch\":\"Branch:\",\"build_finished_restarting_gateway\":\"Gebaut. Neustart…\",\"build_pending\":\"Build ausstehend\",\"build_pending_restart_gateway_to_apply_kirocrew\":\"Gateway neu starten zum Anwenden\",\"building\":\"Build läuft…\",\"built_but_pods_cannot_run_on_this_host_preview_i\":\"Gebaut; Pods laufen hier nicht\",\"cancel\":\"Abbrechen\",\"cancel_staged_cutover\":\"Vorgemerkte Umschaltung abbrechen\",\"cancel_staged_cutover_2\":\"Vorgemerkte Umschaltung abbrechen?\",\"cannot_remove_the_main_worktree\":\"Der Haupt-Worktree kann nicht entfernt werden\",\"cannot_resolve_worktree_path_for_name\":\"Kein Pfad für {{name}}\",\"close\":\"Schließen\",\"closed_has_unmerged_commits\":\"Geschlossen, Commits nicht in main\",\"closed_pr_not_on_main_hint\":\"Geschlossen, nicht gemergt: Entfernen löscht es endgültig.\",\"collapse\":\"Einklappen\",\"commits\":\"Commits:\",\"commits_behind_main_2_one\":\"{{count}} Commit hinter main\",\"commits_behind_main_2_other\":\"{{count}} Commits hinter main\",\"confirm\":\"Bestätigen\",\"conflicts_aborted\":\"Konflikte — abgebrochen\",\"create_release_worktree\":\"Worktree neueste Stable\",\"created_recently\":\"kürzlich erstellt\",\"current_step\":\"aktueller Schritt\",\"cutover_staged_run_cmd_to_finish_or_cancel\":\"Live nach `{{cmd}}` oder im Menü abbrechen\",\"cutover_staged_run_the_restart_command_to_finish\":\"Live nach `{{cmd}}`\",\"delete_anyway\":\"Trotzdem löschen\",\"design_docs\":\"Design-Dokumente:\",\"dev_fleet\":\"Dev Fleet\",\"discard_untracked_files\":\"Löscht auch {{count}} nicht verfolgte Dateien: {{files}}\",\"discovery_error\":\"Fehler bei der Erkennung\",\"disk\":\"Datenträger:\",\"disk_usage_unavailable\":\"Speicherbelegung nicht verfügbar\",\"disk_worktrees\":\"Datenträger (Worktrees)\",\"dismiss\":\"Schließen\",\"dismiss_sync_status\":\"Synchronisierungsstatus schließen\",\"empty_worktree_cannot_be_undone\":\"Leer. Nicht rückgängig zu machen.\",\"expand\":\"Ausklappen\",\"failed\":\"Fehlgeschlagen\",\"failed_to_load_logs\":\"Protokolle konnten nicht geladen werden\",\"fetches_latest_main_and_replays_refused_if_dirty\":\"Spielt auf neuestes main. Bricht bei Konflikt ab.\",\"filter_worktrees\":\"Worktrees filtern…\",\"filter_worktrees_2\":\"Worktrees filtern\",\"finished\":\"Abgeschlossen\",\"force_remove\":\"{{name}} erzwungen entfernen\",\"force_remove_confirm_desc_one\":\"Löscht nicht gemergte Arbeit in {{count}} Worktree. Nicht rückgängig.\",\"force_remove_confirm_desc_other\":\"Löscht nicht gemergte Arbeit in {{count}} Worktrees. Nicht rückgängig.\",\"force_remove_confirm_title\":\"Worktrees zwangsweise entfernen?\",\"force_remove_warning\":\"Entfernen löscht nicht gemergte Arbeit endgültig.\",\"gateway_did_not_come_back_within_60s_reload_the\":\"Gateway nach 60 s nicht zurück. Seite neu laden.\",\"gateway_restarted_mid_sync_run_lost_check_git_st\":\"Gateway mitten im Sync neu gestartet. Pull+Build wiederholen.\",\"git_status_failed\":\"git status fehlgeschlagen\",\"has_unmerged_work_removing_deletes_permanently\":\"Nicht gemergte Arbeit: Entfernen löscht sie.\",\"hide_legacy_worktrees\":\"{{n}} veraltete Worktrees ausblenden\",\"hide_logs\":\"Protokolle ausblenden\",\"issues\":\"Issues:\",\"keep_cutover\":\"Umschaltung behalten\",\"keeps_name_the_live_target_and_discards_the_stag\":\"„{{name}}“ bleibt live; Wechsel zu „{{staged}}“ verworfen.\",\"keeps_the_live_checkout_the_live_target_and_disc\":\"Verwirft den Wechsel zu {{staged}}\",\"keeps_this_checkout_the_live_target_and_discards\":\"Verwirft den Wechsel zu „{{staged}}“\",\"kept\":\"Behalten\",\"kept_discard_untracked_hint\":\"Eine Zeile mit nur Notizdateien löscht diese Dateien.\",\"kept_force_hint\":\"Ankreuzen erzwingt: löscht nicht gemergte Arbeit.\",\"legacy_worktrees_hidden_show\":\"{{n}} veraltete Worktrees ausgeblendet · Anzeigen\",\"live\":\"live\",\"live_checkout_changed_to_name\":\"Jetzt live: „{{name}}“\",\"live_state_unknown\":\"Live-Status nicht verfügbar\",\"live_state_unknown_help\":\"Live-Checkout unbekannt. Vor Live schalten fragen.\",\"live_unverified\":\"live?\",\"load_pod_logs\":\"Pod-Protokolle laden\",\"loading\":\"Wird geladen…\",\"log\":\"Protokoll ▴\",\"log_2\":\"Protokoll ▾\",\"main\":\"· main\",\"make_live\":\"Live schalten\",\"make_live_failed\":\"Live schalten fehlgeschlagen\",\"make_name_live\":\"„{{name}}“ live schalten?\",\"make_live_runs_path\":\"Nächster Start nutzt {{path}}.\",\"marked_live_but_this_install_cant_confirm_it\":\"Paketinstallation: nicht bestätigt\",\"more_actions\":\"Weitere Aktionen\",\"no_candidates_found\":\"Keine Kandidaten gefunden.\",\"no_checkout_found\":\"Kein {{productName}}-Checkout gefunden\",\"no_commits_stale\":\"keine Commits, veraltet\",\"no_venv_ui_build_yet_provision_builds_this_workt\":\"Nicht gebaut: Bereitstellen baut es\",\"no_worktrees_found\":\"Keine Worktrees gefunden\",\"nothing_selected\":\"Nichts ausgewählt\",\"nothing_to_prune\":\"Nichts zu bereinigen\",\"nothing_under_the_worktrees_root_yet\":\"Noch keine Worktrees\",\"open\":\"Öffnen\",\"orphan_pods_label\":\"Verwaiste Pod-Homes: {{value}}\",\"parked_on_branch\":\"Auf {{branch}} geparkt\",\"pending\":\"Ausstehend\",\"pod_cpu\":\"CPU: {{value}}\",\"pod_cpu_usage\":\"Pod-CPU-Auslastung\",\"pod_home_disk\":\"Pod-Home-Speicher: {{value}}\",\"pod_home_size\":\"Pod-Home: {{value}}\",\"pod_homes_left_on_disk_with_no_live_pod\":\"Pod-Homes ohne Pod\",\"pod_memory\":\"Speicher: {{value}}\",\"pod_memory_of_ceiling\":\"Speicher genutzt / Limit\",\"pod_running_on\":\"Pod: läuft auf :\",\"pod_start_failed\":\"Pod-Start fehlgeschlagen\",\"pod_task_chip_one\":\"{{n}} Task\",\"pod_task_chip_other\":\"{{n}} Tasks\",\"pod_task_count\":\"Pod-Tasks\",\"pod_tasks\":\"Tasks: {{value}}\",\"pod_up_name\":\"Pod gestartet: {{name}}\",\"pods_are_unavailable_on_this_host\":\"Pods hier nicht verfügbar\",\"pr\":\"PR:\",\"pr_closed_but_branch_has_newer_commits\":\"Geschlossen, neuere Commits\",\"pr_closed_but_verification_unavailable_retry\":\"PR geschlossen, ungeprüft: erneut\",\"pr_closed_not_on_main\":\"PR geschlossen — nicht in main\",\"pr_closed_uncommitted_changes\":\"PR geschlossen — nicht committete Änderungen\",\"pr_merged\":\"PR zusammengeführt\",\"pr_merged_but_new_commits_pushed_after_merge\":\"Gemergt, dann neue Commits\",\"pr_merged_but_verification_unavailable_retry\":\"PR gemergt, ungeprüft: erneut\",\"pr_merged_safe_to_remove_runs_git_worktree_remov\":\"PR gemergt: sicher zu entfernen. Nicht rückgängig.\",\"pr_merged_uncommitted_changes\":\"PR zusammengeführt, nicht committete Änderungen\",\"pr_open_or_unmerged_commits\":\"PR offen oder nicht zusammengeführte Commits\",\"pr_state_closed\":\"geschlossen\",\"pr_state_merged\":\"gemergt\",\"pr_state_open\":\"offen\",\"protected_worktree\":\"Geschützt: main oder live\",\"provision\":\"Bereitstellen\",\"provision_failed\":\"Bereitstellung fehlgeschlagen\",\"provision_failed_exit_code\":\"Bereitstellung fehlgeschlagen (Exit {{code}})\",\"provision_failed_status\":\"Bereitstellung fehlgeschlagen ({{status}})\",\"provision_failed_to_start\":\"Bereitstellung konnte nicht gestartet werden\",\"provision_polling_timed_out_check_pod_logs\":\"Bereitstellen abgelaufen. Pod-Logs prüfen.\",\"provision_timed_out\":\"Zeitüberschreitung bei der Bereitstellung\",\"provisioned\":\"Bereitgestellt\",\"provisioning\":\"Bereitstellung\",\"prune_complete\":\"Bereinigung abgeschlossen\",\"prune_failed_count_one\":\"Bereinigen: {{count}} fehlgeschlagen\",\"prune_failed_count_other\":\"Bereinigen: {{count}} fehlgeschlagen\",\"prune_failed_to_start\":\"Bereinigung konnte nicht gestartet werden\",\"prune_merged\":\"Zusammengeführte bereinigen\",\"prune_preview_failed\":\"Vorschau der Bereinigung fehlgeschlagen\",\"prune_worktrees\":\"Worktrees bereinigen\",\"pruned_worktrees_one\":\"{{count}} Worktree bereinigt\",\"pruned_worktrees_other\":\"{{count}} Worktrees bereinigt\",\"pruned_worktrees_some_failed_one\":\"{{count}} Worktree bereinigt ({{failed}} fehlgeschlagen)\",\"pruned_worktrees_some_failed_other\":\"{{count}} Worktrees bereinigt ({{failed}} fehlgeschlagen)\",\"pruning_worktrees\":\"Worktrees werden bereinigt\",\"pull_build_2\":\"Pull+Build\",\"pull_build_failed\":\"Pull+Build fehlgeschlagen\",\"pull_build_failed_exit_code_detail\":\"Pull+Build fehlgeschlagen (Exit {{code}}): {{detail}}\",\"pull_build_failed_to_start\":\"Pull+Build konnte nicht gestartet werden\",\"pull_build_main\":\"Pull + Build von main\",\"pulls_main_and_rebuilds_6_min_does_not_restart\":\"Zieht main und baut (~6 Min.). Kein Neustart.\",\"pulls_main_rebuilds_then_restarts_keep_page_open\":\"Zieht main, baut (~6 Min.), startet dann neu.\",\"purpose\":\"Zweck:\",\"qa_pod_is_running_but_failing_its_health_check\":\"Läuft, Health-Check schlägt fehl\",\"qa_pod_is_running_click_open_to_use_it\":\"Läuft: Öffnen zum Nutzen\",\"qa_video\":\"QA + Video\",\"rebase\":\"Rebase\",\"rebase_conflicts\":\"Rebase-Konflikte\",\"rebase_failed\":\"Rebase fehlgeschlagen\",\"rebase_name\":\"„{{name}}“ rebasen?\",\"rebase_onto_main\":\"Rebase auf den Basis-Branch\",\"rebased_head\":\"Rebasiert (HEAD {{head}})\",\"refresh\":\"Aktualisieren\",\"refresh_fleet\":\"Fleet aktualisieren\",\"remove\":\"Entfernen\",\"remove_closed_pr\":\"Entfernen (PR geschlossen)\",\"remove_name\":\"„{{name}}“ entfernen?\",\"remove_selected\":\"Ausgewählte entfernen\",\"removed\":\"Entfernt\",\"removed_name\":\"{{name}} entfernt\",\"removes_worktrees_and_stops_pods_cannot_be_undon\":\"Entfernt Worktrees und stoppt Pods. Kann nicht rückgängig gemacht werden.\",\"removing\":\"Wird entfernt\",\"repoint_the_live_gateway_at_this_worktree_restar\":\"Live-Gateway von hier ausführen (Neustart)\",\"repoint_the_live_gateway_back_at_main_restarts_t\":\"Live-Gateway von main ausführen (Neustart)\",\"restart\":\"Neu starten\",\"restart_failed\":\"Neustart fehlgeschlagen\",\"restart_waits_for_removal\":\"Ein Entfernen läuft. Danach erneut versuchen.\",\"restart_gateway\":\"Gateway neu starten\",\"restart_gateway_2\":\"Gateway neu starten?\",\"restart_gateway_to_apply_the_new_build\":\"Neustart zum Anwenden\",\"restart_pending\":\"Neustart ausstehend\",\"restart_pod\":\"Pod neu starten\",\"restarted_name\":\"{{name}} neu gestartet\",\"restarting_completes_the_pending_cutover_boots\":\"Startet auf „{{staged}}“, nicht dem aktuellen Checkout.\",\"restarting_reconnecting\":\"Neustart — neu verbinden…\",\"rows_count_one\":\"{{n}} Zeile\",\"rows_count_other\":\"{{n}} Zeilen\",\"rows_filtered_count_one\":\"{{shown}} / {{n}} Zeile\",\"rows_filtered_count_other\":\"{{shown}} / {{n}} Zeilen\",\"scanning_merged\":\"Suche nach Zusammengeführten…\",\"select\":\"{{name}} auswählen\",\"sort_behind\":\"Sortierung: zurück\",\"sort_name\":\"Sortierung: Name\",\"sort_recent\":\"Sortierung: kürzlich\",\"sort_status\":\"Sortierung: Status\",\"sort_worktrees\":\"Worktrees sortieren\",\"stages_name_as_the_live_target_to_finish_the_undo\":\"Nutzt „{{name}}“, nachdem Sie `{{cmd}}` ausführen.\",\"stages_the_code_behind_the_live_dashboard_manual\":\"Live nach `{{cmd}}`. Braucht einen gebauten Worktree.\",\"start\":\"Starten\",\"starting\":\"wird gestartet…\",\"starting_pod_for_name_can_take_1_min\":\"Starte {{name}}… (~1 Min.)\",\"stop_pod\":\"Pod stoppen\",\"stopped_name\":\"{{name}} gestoppt\",\"stopping_pod\":\"Pod wird gestoppt\",\"swaps_the_code_behind_the_live_dashboard_to_this\":\"Startet das Gateway auf diesem Worktree. Braucht einen Build.\",\"switches_the_live_dashboard_back_to_name_and_restarts\":\"Startet das Gateway auf „{{name}}“.\",\"sync_progress\":\"Synchronisierungsfortschritt\",\"synced\":\"Synchronisiert\",\"synced_restart_gateway_to_apply_the_new_build\":\"Synchronisiert. Neustart zum Anwenden.\",\"syncing\":\"Wird synchronisiert\",\"the_live_gateway_on_this_port_runs_from_this_che\":\"Das Live-Gateway läuft von hier\",\"the_primary_checkout_is_on_branch_not_base\":\"Auf {{branch}}, nicht {{base}}: Pull+Build abgelehnt\",\"the_primary_checkout_this_fleet_is_discovered_fr\":\"Haupt-Checkout\",\"tickets\":\"Tickets:\",\"toggle_log\":\"Protokoll umschalten\",\"toggle_provision_log\":\"Bereitstellungsprotokoll umschalten\",\"token_mint_failed\":\"Token-Erstellung fehlgeschlagen\",\"total_disk_used_by_running_pod_homes\":\"Speicher der Pod-Homes\",\"uncommitted_changes\":\"nicht committete Änderungen\",\"undo_make_live_failed\":\"Das Dashboard konnte nicht zurückgesetzt werden\",\"restore_installed_build\":\"Installierten Build wiederherstellen\",\"live_target_pinned_notice\":\"Das Dashboard läuft auf einem Worktree, nicht auf dem installierten Build.\",\"restore_installed_build_confirm_restart\":\"Startet das Dashboard mit dem installierten Build neu. Worktrees bleiben.\",\"restore_installed_build_confirm_clear\":\"„Live schalten“ war nur vorgemerkt und lief nie. Nichts wird neu gestartet.\",\"restore_installed_build_confirm_manual\":\"Zum Abschluss {{cmd}} in einem Terminal außerhalb der Worktrees ausführen.\",\"restore_installed_build_failed\":\"Installierter Build nicht wiederhergestellt\",\"restore_installed_build_stop_worktree\":\"Worktree nicht mehr nutzen\",\"restore_installed_restart_pending\":\"Worktree läuft noch. Zum Abschluss {{cmd}} außerhalb der Worktrees ausführen.\",\"undo_to_name\":\"Zu {{name}} zurückkehren\",\"up_to_date_with_main\":\"auf dem Stand von main\",\"verifying\":\"Wird überprüft\",\"waiting_for_the_new_gateway_process_the_page_rel\":\"Die Seite lädt neu, sobald es zurück ist.\",\"worktrees_created_under_a_previous_repository_na\":\"Unter altem Repo-Namen erstellt\",\"add_host\":\"Host hinzufügen\",\"add_host_failed\":\"Host konnte nicht hinzugefügt werden\",\"api_key\":\"API-Schlüssel\",\"api_key_removed\":\"API-Schlüssel entfernt\",\"api_key_saved\":\"Ein Schlüssel ist gespeichert.\",\"aws_profile\":\"AWS-Profil\",\"branches\":\"Branches\",\"host_kind\":\"Art des Hosts\",\"host_online\":\"Online\",\"host_starting\":\"Startet\",\"hosts\":\"Hosts\",\"hosts_unavailable\":\"Hosts konnten nicht gelesen werden\",\"no_aws_profiles\":\"Kein AWS-Profil registriert\",\"no_branch_matches\":\"Kein Treffer\",\"no_output_yet\":\"(noch keine Ausgabe)\",\"no_pod_running\":\"Kein Pod läuft.\",\"pod_sign_in\":\"Pod-Anmeldung\",\"pods_on_host\":\"Pods auf {{host}}\",\"pods_on_this_computer\":\"Pods auf diesem Computer\",\"pr_state_draft\":\"Entwurf\",\"region\":\"Region\",\"remove_host_desc\":\"Löscht die Maschine und alles darauf. Nicht rückgängig.\",\"remove_host_failed\":\"Host konnte nicht entfernt werden\",\"remove_host_name\":\"Host {{name}} entfernen\",\"remove_key\":\"Schlüssel entfernen\",\"replace_key\":\"Schlüssel ersetzen\",\"save\":\"Speichern\",\"set_up\":\"Einrichten\",\"sign_in_api_key\":\"Kiro-API-Schlüssel\",\"sign_in_failed\":\"Pod-Anmeldung konnte nicht gespeichert werden\",\"sign_in_help\":\"Kiro Crew bewahrt den Schlüssel; er wird nie wieder gezeigt.\",\"sign_in_host\":\"Anmeldung dieses Computers\",\"sign_in_saved\":\"Pod-Anmeldung gespeichert\",\"sign_in_unavailable\":\"Pod-Anmeldung konnte nicht gelesen werden\",\"size\":\"Größe\",\"stage_merged\":\"Gemergt\",\"stage_not_built\":\"Nicht gebaut\",\"stage_ready\":\"Bereit\",\"stage_ready_hint\":\"Gebaut: Pod starten\",\"stage_running\":\"Läuft\",\"stage_unhealthy\":\"Fehlerhaft\",\"start_pod\":\"Pod starten\",\"this_computer\":\"Dieser Computer\",\"host_pods_one\":\"{{n}} Pod\",\"host_pods_other\":\"{{n}} Pods\",\"sync_timed_out\":\"Nach 30 Min. abgebrochen\",\"prune_not_processed\":\"Nicht verarbeitet\",\"logs_empty\":\"(leer)\",\"notes\":\"Hinweise\",\"pr_number_state\":\"#{{number}} {{state}}\",\"notes_count_one\":\"{{n}} Hinweis\",\"notes_count_other\":\"{{n}} Hinweise\",\"host_cancelled\":\"Abgebrochen\",\"host_failed\":\"Fehlgeschlagen\",\"host_label\":\"Name (optional)\",\"host_launch_started\":\"Start begonnen (~10 Min.)\",\"host_limit_reached\":\"Host-Limit erreicht. Erst einen entfernen.\",\"host_needs_sign_in\":\"Wartet auf Ihre Anmeldung\",\"host_removed_when\":\"wird {{when}} entfernt\",\"host_removing\":\"Entferne {{name}}\",\"host_stopped\":\"Angehalten\",\"hosts_need_newer\":\"Hosts brauchen ein neueres Kiro Crew\",\"hosts_not_approved\":\"Neuen Zugriff von Dev Fleet unter Apps freigeben.\",\"lifetime_hours\":\"Lebensdauer (Stunden)\",\"profile_registered\":\"Profil {{name}} registriert\",\"profiles_cannot_list\":\"Braucht AWS CLI v2 für Profile\",\"profiles_unavailable\":\"AWS-Profile konnten nicht gelesen werden\",\"region_placeholder\":\"Die Region des Profils\",\"register_profile_failed\":\"Das Profil konnte nicht registriert werden\",\"remove_host\":\"Maschine löschen\",\"sign_in_needs_newer\":\"Braucht ein neueres Kiro Crew\",\"sign_in_not_approved\":\"Neuen Zugriff von Dev Fleet unter Apps freigeben.\",\"step_connect\":\"Verbinden\",\"step_preflight\":\"Prüfen\",\"step_provision\":\"Bereitstellen\",\"step_signin\":\"Anmelden\",\"host_up_unsigned\":\"Läuft, nicht angemeldet\",\"host_sign_in_with_key\":\"Mit API-Schlüssel anmelden\",\"pod_open_forward\":\"{{name}} auf {{host}} geöffnet (Link 2 h)\",\"pod_starting_on_host\":\"Starte {{name}} auf {{host}} ({{commit}})\",\"pod_dirty_not_shipped\":\"Nicht committete Änderungen in {{name}} nicht gesendet\",\"remote_phase\":\"Auf {{host}}: {{phase}}\",\"remote_failed\":\"Der Pod ist nicht gestartet.\",\"host_removing_state\":\"Wird entfernt\",\"host_removal_failed\":\"Entfernen fehlgeschlagen\",\"host_removal_retry\":\"Versuche: {{n}}\",\"host_pods_of_max\":\"{{n}} von {{max}} Pods\",\"host_pod_limit\":\"Host voll ({{n}} von {{max}} Pods)\",\"remote_link_open\":\"Link offen, schließt {{when}}\",\"close_link\":\"Link schließen\",\"link_closed\":\"Link zu {{name}} geschlossen\",\"host_not_ready_note\":\"{{host}} ist noch nicht online.\",\"pods_limits_not_enforced\":\"Keine Pod-Limits\",\"pods_unreadable\":\"Pods nicht lesbar: {{reason}}\",\"host_pods_unknown\":\"Pods unbekannt\",\"machine_name\":\"Maschinenname\",\"machine_name_after\":\"Maschinenname nach {{prefix}}\",\"machine_name_rule\":\"Nach {{prefix}}, bis {{max}} Zeichen\",\"machine_name_none_fits\":\"Kein Name passt zu dieser Spur\",\"host_failed_note\":\"{{host}} fehlgeschlagen. In der Leiste entfernen.\",\"pod_process_died\":\"Prozess beendet\",\"pod_process_died_hint\":\"Abgestürzt oder beendet. Pod starten startet ihn neu.\",\"host_code_help\":\"Diesen Code auf der Anmeldeseite eingeben.\",\"host_code_open\":\"Anmeldeseite öffnen\",\"host_code_new\":\"Neuen Code anzeigen\",\"host_code_signed_in\":\"Schon angemeldet.\",\"host_code_not_waiting\":\"Keine Anmeldung offen.\",\"host_code_unreadable\":\"Kein Code erhalten.\",\"host_code_settings\":\"Remote-Crew-Einstellungen\",\"host_sign_in_legend\":\"Bei Kiro anmelden\",\"host_sign_in_with_code\":\"Mit Code anmelden\",\"host_sign_in_skip\":\"Abgemeldet lassen\",\"no_aws_profiles_anywhere\":\"Keine AWS-Profile. Zuerst aws configure ausführen.\",\"pod_state_unknown\":\"Status unbekannt\",\"pod_state_unknown_hint\":\"Pods nicht lesbar\",\"sign_in_in_effect\":\"aktiv\",\"sign_in_key_works\":\"Funktioniert\",\"sign_in_key_missing\":\"Kein Schlüssel\",\"sign_in_host_works\":\"Funktioniert\",\"sign_in_host_needs\":\"Braucht Anmeldung und Vorschau\",\"new_pod_from_source\":\"Neuer Pod aus einer Quelle\",\"source_help\":\"Startet auf {{host}}.\",\"source_search\":\"Branch, #PR oder Commit\",\"source_choose\":\"Quelle\",\"source_use_typed\":\"{{text}} verwenden\",\"source_group_channels\":\"Kanäle\",\"source_group_insider\":\"Insider-Versionen\",\"source_group_stable\":\"Stabile Versionen\",\"source_group_lts\":\"LTS-Versionen\",\"source_group_configured\":\"Konfigurierte Kanäle\",\"source_group_prs\":\"Offene Pull Requests\",\"source_group_branches\":\"Branches\",\"source_main_sub\":\"neuester Commit, {{commit}}\",\"source_nightly_sub\":\"main bei {{commit}}, gebaut {{built}}\",\"source_newest\":\"neueste: {{version}}\",\"source_channel_pinned\":\"{{label}}: festgelegter Commit\",\"source_channel_empty\":\"keine Version aufgeführt\",\"source_channel_skipped\":\"Kanal übersprungen: {{reason}}\",\"source_owner_only_remote\":\"Nur Besitzer (Remote {{remote}})\",\"source_pr_by\":\"von {{author}}\",\"source_fork\":\"Fork\",\"source_fork_confirm\":\"Fork #{{number}} von {{author}} ({{commit}}) läuft als Sie. Trotzdem starten.\",\"source_fork_no_head\":\"Der Head-Commit von #{{number}} ist nicht lesbar, daher kein Start.\",\"source_more_rows\":\"{{n}} weitere: tippen zum Eingrenzen\",\"source_older\":\"Ältere: Version tippen, z. B. stable:0.9.0\",\"source_no_gh\":\"Bei gh anmelden, um PRs zu sehen\",\"source_reset_needed\":\"Ein Windows-Pod kann nicht neu starten. Die Aktualisierung löscht seine Daten.\",\"source_reset_go\":\"Daten löschen und neu starten\",\"source_list_failed\":\"Quellen nicht abrufbar\",\"source_stop_after\":\"Anhalten nach\",\"source_stop_worktree\":\"Nur Worktree\",\"source_stop_build\":\"Bauen, nicht starten\",\"source_stop_start\":\"Bauen und starten\",\"source_remote_builds\":\"{{host}} baut es\",\"source_existing\":\"Aktualisiert {{name}}, nur Fast-Forward\",\"source_build_note\":\"Nicht der ausgelieferte Build\",\"source_start\":\"Bauen und starten\",\"source_build\":\"Bauen\",\"source_make_worktree\":\"Worktree erstellen\",\"source_update_rebuild\":\"Aktualisieren und neu bauen\",\"source_start_failed\":\"Start fehlgeschlagen\",\"source_steps\":\"Schritte\",\"source_job_head\":\"{{source}} auf {{host}}\",\"source_step_resolve\":\"Commit ermitteln\",\"source_step_fetch\":\"Abrufen\",\"source_step_worktree\":\"Worktree\",\"source_step_build\":\"Bauen\",\"source_step_start\":\"Pod starten\",\"source_state_pending\":\"wartet\",\"source_state_active\":\"läuft\",\"source_state_done\":\"fertig\",\"source_state_skipped\":\"übersprungen\",\"source_state_failed\":\"fehlgeschlagen\",\"source_done_up\":\"Pod {{name}} läuft.\",\"source_done_stopped\":\"{{name}} bereit, nicht gestartet\",\"source_ended_ok\":\"{{name}} ist bereit\",\"source_moved\":\"{{name}} bewegt: {{at}} → {{now}}\",\"source_pull_rebuild\":\"Pullen und neu bauen\",\"sign_in_host_login\":\"Anmeldung von Kiro Crew auf diesem Computer\",\"sign_in_reason_locked\":\"Von diesem Build gesperrt\",\"sign_in_reason_not_signed_in\":\"Auf diesem Computer anmelden\",\"sign_in_reason_no_lend\":\"Unter Apps freigeben\",\"sign_in_reason_not_allowed\":\"Speichern zum Einschalten\",\"sign_in_reason_unknown\":\"Funktioniert nicht\",\"host_code_lapsed\":\"Code abgelaufen\",\"host_code_left\":\"noch {{n}} s\",\"host_code_ran_out\":\"Code abgelaufen\",\"host_pod_key_sent\":\"Pod-Schlüssel gesendet\",\"host_pods_signed_in_too\":\"Pods darauf auch angemeldet\",\"host_pods_not_signed_in\":\"Pods darauf nicht angemeldet\",\"pod_problem_locked\":\"Abgemeldet: von diesem Build gesperrt\",\"pod_problem_not_allowed\":\"Abgemeldet: Pod-Anmeldung wählen\",\"pod_problem_no_lend_grant\":\"Abgemeldet: unter Apps freigeben\",\"pod_problem_no_host_gateway\":\"Abgemeldet: neu starten, wenn Kiro Crew läuft\",\"pod_problem_host_not_signed_in\":\"Abgemeldet: auf diesem Computer anmelden\",\"sign_in_not_set_up\":\"Nicht eingerichtet\",\"sign_in_old_host_on\":\"Nicht eingerichtet: nur mit aktivierter Vorschau.\",\"sign_in_old_host_off\":\"Nicht eingerichtet: neue Pods starten abgemeldet.\",\"sign_in_open_apps\":\"Dev Fleet unter Apps öffnen\",\"sign_in_recheck\":\"Erneut prüfen\",\"host_elapsed_min\":\"{{n}} Min.\",\"host_state_step\":\"{{state}}: {{step}}, {{elapsed}}\",\"host_state_step_only\":\"{{state}}: {{step}}\",\"reason_details\":\"Details\",\"remote_row_clean\":\"nichts zurückgelassen\",\"remote_row_commit\":\"gesendet: {{commit}}\",\"remote_row_dirty\":\"Nicht Committetes nicht gesendet\",\"remote_row_phase\":\"Phase: {{phase}}\",\"remote_stuck_job\":\"{{phase}} seit {{n}} Min.; Host-Auftrag gestoppt.\",\"remote_stuck_phase\":\"{{phase}} seit {{n}} Min., unverändert.\",\"remote_stuck_title\":\"Pod hängt evtl.\",\"pods_limits_tip\":\"Kein systemd hier: Speicher-, CPU- und Task-Limits sind aus, ein abgestürzter Pod bleibt aus.\",\"source_build_tip\":\"Meldet die nächste Version und einen Source-Build und nutzt die Engine dieses Computers.\",\"host_removing_for\":\"Wird entfernt, {{n}} s\",\"remote_job_gone\":\"Host-Auftrag beendet.\",\"remote_phase_timed_out\":\"Schritt zu lang.\",\"remote_job_stopped\":\"Host-Auftrag gestoppt.\",\"already_running\":\"Läuft bereits\",\"already_stopped\":\"Bereits gestoppt\",\"recorded_for_next_boot\":\"Läuft weiter; gilt ab dem nächsten Start\",\"already_gone\":\"Bereits entfernt\",\"provision_elsewhere\":\"Wird anderswo gebaut\",\"live_changed_elsewhere\":\"Anderswo geändert\",\"add_host_billed\":\"Kostenpflichtige Maschine in Ihrem Konto\",\"host_count_of_max\":\"{{live}} von {{max}}\",\"removed_after_h\":\"nach {{hours}} h entfernt\",\"hours_short\":\"{{n}} h\",\"host_options\":\"Optionen\",\"profile_new\":\"neu\",\"pod_reading\":\"Wird gelesen\",\"pod_sign_in_host\":\"Host-Anmeldung\",\"pod_sign_in_api_key\":\"API-Schlüssel\",\"pod_sign_in_host_login\":\"Dieser Computer\",\"pod_sign_in_none\":\"Abgemeldet\",\"host_nothing_created\":\"Nichts erstellt\",\"host_forget\":\"Vergessen\",\"host_forget_at\":\"Vergessen {{when}}\",\"host_may_remain\":\"Diese können noch Kosten verursachen.\",\"host_not_forgotten\":\"Nicht vergessen\",\"host_removal_next\":\"nächster {{when}}\",\"checkout_set_label\":\"Checkout wählen\",\"host_removing_note\":\"{{host}} wird entfernt.\",\"host_removal_failed_note\":\"Entfernen von {{host}} fehlgeschlagen. Kiro Crew versucht es erneut.\",\"pod_host_removing\":\"Host wird entfernt\",\"remote_sent\":\"{{size}} gesendet, {{s}} s\",\"remote_sent_thin\":\"dünnes Paket\",\"remote_sent_whole\":\"ganzes Paket\",\"remote_sent_nothing\":\"Schon auf dem Host\",\"remote_sent_public\":\"Aus öffentlichem main\",\"remote_pack_whole\":\"Ganz gesendet: hier fehlen Objekte.\",\"change\":\"Ändern\",\"checkout_path\":\"Pfad\",\"checkout_env_override\":\"KIROCREW_DEVFLEET_REPO hat Vorrang.\",\"checkout_own_risk\":\"Führt Kiro Crew aus: Pull+Build baut es neu.\",\"fetch_bases_offer\":\"Abrufen, nächstes Mal kleiner senden\",\"fetch_bases_what\":\"{{n}} Versionen, ~{{mib}} MiB\",\"fetch_bases_on\":\"Zuerst abrufen: an\",\"turn_off\":\"Ausschalten\",\"nothing_sent\":\"Nichts gesendet\",\"sent_size\":\"{{size}} gesendet\",\"rebuilding\":\"Wird neu gebaut\",\"new_machine\":\"Neue Maschine\",\"existing_machine\":\"Vorhandene Maschine\",\"ssh_destination\":\"SSH-Ziel\",\"ssh_destination_placeholder\":\"Alias oder user@host\",\"ssh_port\":\"Port\",\"can_run_pods\":\"Kann Pods ausführen\",\"cannot_run_pods\":\"Kann keine Pods ausführen\",\"run_in_terminal\":\"Im Terminal ausführen\",\"copy\":\"Kopieren\",\"key_not_checked_details\":\"Ihre SSH-Konfiguration prüft den Schlüssel dieses Hosts nicht.\",\"not_ready\":\"Nicht bereit\",\"detach_host_name\":\"{{name}} trennen\",\"detach_keeps\":\"Trennen behält Maschine und Dateien.\",\"also_delete_pods_folder\":\"Auch den Host-Pod-Ordner löschen\",\"detach\":\"Trennen\",\"host_detached\":\"{{name}} getrennt\",\"host_other_app\":\"Für eine andere App verbunden\",\"attach_user_tip\":\"Wartet auf den SSH-Benutzer\",\"pod_sign_in_differs_tip\":\"Pods sind auf {{mode}} eingestellt\",\"key_remove_pending\":\"Schlüssel wird entfernt\",\"key_acknowledge\":\"Schlüssel empfangen lassen\",\"owner_must_read\":\"Der Eigentümer des Rechners muss das bestätigen:\",\"provider\":\"Anbieter\",\"billed_for\":\"Abgerechnet: {{what}}\",\"size_vcpu\":\"{{n}} vCPU\",\"size_gb\":\"{{n}} GB\",\"inferred_not_fetched\":\"Bis du ihn wählst, wird nichts abgerufen oder geändert.\",\"not_fetched\":\"nicht abgerufen\",\"host_attached\":\"Rechner angebunden\",\"host_attached_no_pods\":\"Rechner angebunden, kann aber noch keine Pods ausführen\",\"detach_stops_pods_one\":\"Sein Pod dort wird gestoppt.\",\"detach_stops_pods_other\":\"Seine {{count}} Pods dort werden gestoppt.\",\"host_failed_still_bills\":\"Der Rechner läuft weiter und kostet, bis er entfernt ist\",\"host_not_listed\":\"Dieser Host steht gerade nicht in der Liste.\"},\"coreNotices\":{\"attach_notice\":\"Ein Pod dort läuft als {{user}} und kann die Dateien dieses Benutzers lesen und ändern.\",\"attach_key_notice\":\"Ein Pod dort läuft als {{user}}, kann die Dateien dieses Benutzers lesen und ändern und erhält den Kiro-API-Schlüssel der Pods.\"}}")
	},
	en: {
		api: { "client": {
			"proxy_challenge_reload": "Access proxy refused it. Reload this tab.",
			"server_temporarily_unavailable_http_status": "Server unavailable (HTTP {{status}})"
		} },
		apps: {
			"backend": {
				"restart_exhausted_message_one": "Restart failed {{count}} time. Turn {{app}} off and on.",
				"restart_exhausted_message_other": "Restart failed {{count}} times. Turn {{app}} off and on.",
				"restart_exhausted_title": "{{app}} keeps failing to restart"
			},
			"devFleet": { "manifest": {
				"display_name": "Dev Fleet",
				"page_label": "Dev Fleet"
			} }
		},
		pages: /* @__PURE__ */ JSON.parse("{\"devFleetPage\":{\"applies_the_last_pull_build_the_dashboard_will_b\":\"Applies the last Pull+Build. The page reconnects.\",\"backend_unavailable\":\"Backend unavailable\",\"branch\":\"Branch:\",\"build_finished_restarting_gateway\":\"Built. Restarting…\",\"build_pending\":\"build pending\",\"build_pending_restart_gateway_to_apply_kirocrew\":\"Restart the gateway to apply\",\"building\":\"Building…\",\"built_but_pods_cannot_run_on_this_host_preview_i\":\"Built; pods cannot run here\",\"cancel\":\"Cancel\",\"cancel_staged_cutover\":\"Cancel staged cutover\",\"cancel_staged_cutover_2\":\"Cancel staged cutover?\",\"cannot_remove_the_main_worktree\":\"Cannot remove the main worktree\",\"cannot_resolve_worktree_path_for_name\":\"No path for {{name}}\",\"close\":\"Close\",\"closed_has_unmerged_commits\":\"Closed, commits not on main\",\"closed_pr_not_on_main_hint\":\"Closed, unmerged: removal deletes it for good.\",\"collapse\":\"Collapse\",\"commits\":\"Commits:\",\"commits_behind_main_2_one\":\"{{count}} commit behind main\",\"commits_behind_main_2_other\":\"{{count}} commits behind main\",\"confirm\":\"Confirm\",\"conflicts_aborted\":\"Conflicts — aborted\",\"create_release_worktree\":\"Latest stable worktree\",\"created_recently\":\"created recently\",\"current_step\":\"current step\",\"cutover_staged_run_cmd_to_finish_or_cancel\":\"Live after `{{cmd}}`, or cancel in the menu\",\"cutover_staged_run_the_restart_command_to_finish\":\"Live after `{{cmd}}`\",\"delete_anyway\":\"Delete anyway\",\"design_docs\":\"Design docs:\",\"dev_fleet\":\"Dev Fleet\",\"discard_untracked_files\":\"Also deletes {{count}} untracked files: {{files}}\",\"discovery_error\":\"Discovery Error\",\"disk\":\"Disk:\",\"disk_usage_unavailable\":\"Disk usage unavailable\",\"disk_worktrees\":\"Disk (worktrees)\",\"dismiss\":\"Dismiss\",\"dismiss_sync_status\":\"Dismiss sync status\",\"empty_worktree_cannot_be_undone\":\"Empty. Cannot be undone.\",\"expand\":\"Expand\",\"failed\":\"Failed\",\"failed_to_load_logs\":\"Failed to load logs\",\"fetches_latest_main_and_replays_refused_if_dirty\":\"Replays onto latest main. Aborts on conflict.\",\"filter_worktrees\":\"Filter worktrees…\",\"filter_worktrees_2\":\"Filter worktrees\",\"finished\":\"Finished\",\"force_remove\":\"Force remove {{name}}\",\"force_remove_confirm_desc_one\":\"Deletes unmerged work in {{count}} worktree for good.\",\"force_remove_confirm_desc_other\":\"Deletes unmerged work in {{count}} worktrees for good.\",\"force_remove_confirm_title\":\"Force remove worktrees?\",\"force_remove_warning\":\"Removal deletes unmerged work for good.\",\"gateway_did_not_come_back_within_60s_reload_the\":\"Gateway not back after 60 s. Reload the page.\",\"gateway_restarted_mid_sync_run_lost_check_git_st\":\"Gateway restarted mid-sync. Run Pull+Build again.\",\"git_status_failed\":\"git status failed\",\"has_unmerged_work_removing_deletes_permanently\":\"Has unmerged work: removal deletes it.\",\"hide_legacy_worktrees\":\"Hide {{n}} legacy worktrees\",\"hide_logs\":\"Hide logs\",\"issues\":\"Issues:\",\"keep_cutover\":\"Keep cutover\",\"keeps_name_the_live_target_and_discards_the_stag\":\"Keeps “{{name}}” live; drops the switch to “{{staged}}”.\",\"keeps_the_live_checkout_the_live_target_and_disc\":\"Drops the switch to {{staged}}\",\"keeps_this_checkout_the_live_target_and_discards\":\"Drops the switch to “{{staged}}”\",\"kept\":\"Kept\",\"kept_discard_untracked_hint\":\"Checking a scratch-only row deletes its files.\",\"kept_force_hint\":\"Check to force: deletes unmerged work.\",\"legacy_worktrees_hidden_show\":\"{{n}} legacy worktrees hidden · Show\",\"live\":\"live\",\"live_checkout_changed_to_name\":\"Now live: “{{name}}”\",\"live_state_unknown\":\"Live state unavailable\",\"live_state_unknown_help\":\"Live checkout unknown. Ask before Make live.\",\"live_unverified\":\"live?\",\"load_pod_logs\":\"Load pod logs\",\"loading\":\"Loading…\",\"log\":\"log ▴\",\"log_2\":\"log ▾\",\"main\":\"· main\",\"make_live\":\"Make live\",\"make_live_failed\":\"Make live failed\",\"make_name_live\":\"Make “{{name}}” live?\",\"make_live_runs_path\":\"Next start runs {{path}}.\",\"marked_live_but_this_install_cant_confirm_it\":\"Packaged install: not confirmed\",\"more_actions\":\"More actions\",\"no_candidates_found\":\"No candidates found.\",\"no_checkout_found\":\"No {{productName}} checkout found\",\"no_commits_stale\":\"no commits, stale\",\"no_venv_ui_build_yet_provision_builds_this_workt\":\"Not built: Provision builds it\",\"no_worktrees_found\":\"No worktrees found\",\"nothing_selected\":\"Nothing selected\",\"nothing_to_prune\":\"Nothing to prune\",\"nothing_under_the_worktrees_root_yet\":\"No worktrees yet\",\"open\":\"Open\",\"orphan_pods_label\":\"Orphan pod homes: {{value}}\",\"parked_on_branch\":\"Parked on {{branch}}\",\"pending\":\"Pending\",\"pod_cpu\":\"CPU: {{value}}\",\"pod_cpu_usage\":\"Pod CPU usage\",\"pod_home_disk\":\"Pod-home disk: {{value}}\",\"pod_home_size\":\"Pod home: {{value}}\",\"pod_homes_left_on_disk_with_no_live_pod\":\"Pod homes with no pod\",\"pod_memory\":\"Memory: {{value}}\",\"pod_memory_of_ceiling\":\"Memory used / limit\",\"pod_running_on\":\"Pod: running on :\",\"pod_start_failed\":\"Pod start failed\",\"pod_task_chip_one\":\"{{n}} task\",\"pod_task_chip_other\":\"{{n}} tasks\",\"pod_task_count\":\"Pod tasks\",\"pod_tasks\":\"Tasks: {{value}}\",\"pod_up_name\":\"Pod up: {{name}}\",\"pods_are_unavailable_on_this_host\":\"Pods unavailable here\",\"pr\":\"PR:\",\"pr_closed_but_branch_has_newer_commits\":\"Closed, newer commits\",\"pr_closed_but_verification_unavailable_retry\":\"PR closed, unverified: retry\",\"pr_closed_not_on_main\":\"PR closed — not on main\",\"pr_closed_uncommitted_changes\":\"PR closed — uncommitted changes\",\"pr_merged\":\"PR merged\",\"pr_merged_but_new_commits_pushed_after_merge\":\"Merged, then new commits\",\"pr_merged_but_verification_unavailable_retry\":\"PR merged, unverified: retry\",\"pr_merged_safe_to_remove_runs_git_worktree_remov\":\"PR merged: safe to remove. Cannot be undone.\",\"pr_merged_uncommitted_changes\":\"PR merged, uncommitted changes\",\"pr_open_or_unmerged_commits\":\"PR open or unmerged commits\",\"pr_state_closed\":\"closed\",\"pr_state_merged\":\"merged\",\"pr_state_open\":\"open\",\"protected_worktree\":\"Protected: main or live\",\"provision\":\"Provision\",\"provision_failed\":\"Provision failed\",\"provision_failed_exit_code\":\"Provision failed (exit {{code}})\",\"provision_failed_status\":\"Provision failed ({{status}})\",\"provision_failed_to_start\":\"Provision failed to start\",\"provision_polling_timed_out_check_pod_logs\":\"Provision timed out. Check pod logs.\",\"provision_timed_out\":\"Provision timed out\",\"provisioned\":\"Provisioned\",\"provisioning\":\"Provisioning\",\"prune_complete\":\"Prune complete\",\"prune_failed_count_one\":\"Prune: {{count}} failed\",\"prune_failed_count_other\":\"Prune: {{count}} failed\",\"prune_failed_to_start\":\"Prune failed to start\",\"prune_merged\":\"Prune merged\",\"prune_preview_failed\":\"Prune preview failed\",\"prune_worktrees\":\"Prune worktrees\",\"pruned_worktrees_one\":\"Pruned {{count}} worktree\",\"pruned_worktrees_other\":\"Pruned {{count}} worktrees\",\"pruned_worktrees_some_failed_one\":\"Pruned {{count}} worktree ({{failed}} failed)\",\"pruned_worktrees_some_failed_other\":\"Pruned {{count}} worktrees ({{failed}} failed)\",\"pruning_worktrees\":\"Pruning worktrees\",\"pull_build_2\":\"Pull+Build\",\"pull_build_failed\":\"Pull+Build failed\",\"pull_build_failed_exit_code_detail\":\"Pull+Build failed (exit {{code}}): {{detail}}\",\"pull_build_failed_to_start\":\"Pull+Build failed to start\",\"pull_build_main\":\"Pull + Build main\",\"pulls_main_and_rebuilds_6_min_does_not_restart\":\"Pulls main and rebuilds (~6 min). No restart.\",\"pulls_main_rebuilds_then_restarts_keep_page_open\":\"Pulls main, rebuilds (~6 min), then restarts.\",\"purpose\":\"Purpose:\",\"qa_pod_is_running_but_failing_its_health_check\":\"Running, failing health check\",\"qa_pod_is_running_click_open_to_use_it\":\"Running: Open to use it\",\"qa_video\":\"QA + video\",\"rebase\":\"Rebase\",\"rebase_conflicts\":\"Rebase conflicts\",\"rebase_failed\":\"Rebase failed\",\"rebase_name\":\"Rebase “{{name}}”?\",\"rebase_onto_main\":\"Rebase onto base branch\",\"rebased_head\":\"Rebased (HEAD {{head}})\",\"refresh\":\"Refresh\",\"refresh_fleet\":\"Refresh fleet\",\"remove\":\"Remove\",\"remove_closed_pr\":\"Remove (closed PR)\",\"remove_name\":\"Remove “{{name}}”?\",\"remove_selected\":\"Remove selected\",\"removed\":\"Removed\",\"removed_name\":\"Removed {{name}}\",\"removes_worktrees_and_stops_pods_cannot_be_undon\":\"Removes worktrees and stops pods for good.\",\"removing\":\"Removing\",\"repoint_the_live_gateway_at_this_worktree_restar\":\"Run the live gateway from here (restarts)\",\"repoint_the_live_gateway_back_at_main_restarts_t\":\"Run the live gateway from main (restarts)\",\"restart\":\"Restart\",\"restart_failed\":\"Restart failed\",\"restart_waits_for_removal\":\"A removal is running. Try again after.\",\"restart_gateway\":\"Restart gateway\",\"restart_gateway_2\":\"Restart gateway?\",\"restart_gateway_to_apply_the_new_build\":\"restart to apply\",\"restart_pending\":\"Restart pending\",\"restart_pod\":\"Restart pod\",\"restarted_name\":\"Restarted {{name}}\",\"restarting_completes_the_pending_cutover_boots\":\"Restarts on “{{staged}}”, not the current checkout.\",\"restarting_reconnecting\":\"Restarting — reconnecting…\",\"rows_count_one\":\"{{n}} row\",\"rows_count_other\":\"{{n}} rows\",\"rows_filtered_count_one\":\"{{shown}} / {{n}} row\",\"rows_filtered_count_other\":\"{{shown}} / {{n}} rows\",\"scanning_merged\":\"Scanning for merged…\",\"select\":\"Select {{name}}\",\"sort_behind\":\"Sort: behind\",\"sort_name\":\"Sort: name\",\"sort_recent\":\"Sort: recent\",\"sort_status\":\"Sort: status\",\"sort_worktrees\":\"Sort worktrees\",\"stages_name_as_the_live_target_to_finish_the_undo\":\"Uses “{{name}}” after you run `{{cmd}}`.\",\"stages_the_code_behind_the_live_dashboard_manual\":\"Live after you run `{{cmd}}`. Needs a built worktree.\",\"start\":\"Start\",\"starting\":\"starting…\",\"starting_pod_for_name_can_take_1_min\":\"Starting {{name}}… (~1 min)\",\"stop_pod\":\"Stop pod\",\"stopped_name\":\"Stopped {{name}}\",\"stopping_pod\":\"Stopping pod\",\"swaps_the_code_behind_the_live_dashboard_to_this\":\"Restarts the gateway on this worktree. Needs a build.\",\"switches_the_live_dashboard_back_to_name_and_restarts\":\"Restarts the gateway on “{{name}}”.\",\"sync_progress\":\"Sync progress\",\"synced\":\"Synced\",\"synced_restart_gateway_to_apply_the_new_build\":\"Synced. Restart to apply.\",\"syncing\":\"Syncing\",\"the_live_gateway_on_this_port_runs_from_this_che\":\"The live gateway runs from here\",\"the_primary_checkout_is_on_branch_not_base\":\"On {{branch}}, not {{base}}: Pull+Build refused\",\"the_primary_checkout_this_fleet_is_discovered_fr\":\"Main checkout\",\"tickets\":\"Tickets:\",\"toggle_log\":\"Toggle log\",\"toggle_provision_log\":\"Toggle provision log\",\"token_mint_failed\":\"Token mint failed\",\"total_disk_used_by_running_pod_homes\":\"Disk used by pod homes\",\"uncommitted_changes\":\"uncommitted changes\",\"undo_make_live_failed\":\"Could not switch the dashboard back\",\"restore_installed_build\":\"Restore installed build\",\"live_target_pinned_notice\":\"The dashboard runs a worktree, not the installed build.\",\"restore_installed_build_confirm_restart\":\"Restarts the dashboard on the installed build. Your worktrees are kept.\",\"restore_installed_build_confirm_clear\":\"A Make live was staged but never ran, so nothing restarts.\",\"restore_installed_build_confirm_manual\":\"To finish, run {{cmd}} in a terminal outside any worktree folder.\",\"restore_installed_build_failed\":\"Could not restore the installed build\",\"restore_installed_build_stop_worktree\":\"Stop using worktree\",\"restore_installed_restart_pending\":\"Still running the worktree. To finish, run {{cmd}} outside any worktree folder.\",\"undo_to_name\":\"Switch back to {{name}}\",\"up_to_date_with_main\":\"up to date with main\",\"verifying\":\"Verifying\",\"waiting_for_the_new_gateway_process_the_page_rel\":\"The page reloads when it is back.\",\"worktrees_created_under_a_previous_repository_na\":\"Made under an old repo name\",\"add_host\":\"Add host\",\"add_host_failed\":\"Could not add the host\",\"api_key\":\"API key\",\"api_key_removed\":\"API key removed\",\"api_key_saved\":\"A key is saved.\",\"aws_profile\":\"AWS profile\",\"branches\":\"Branches\",\"host_kind\":\"Kind of host\",\"host_online\":\"Online\",\"host_starting\":\"Starting\",\"hosts\":\"Hosts\",\"hosts_unavailable\":\"Hosts could not be read\",\"no_aws_profiles\":\"No AWS profile registered\",\"no_branch_matches\":\"No match\",\"no_output_yet\":\"(no output yet)\",\"no_pod_running\":\"No pod running.\",\"pod_sign_in\":\"Pod sign-in\",\"pods_on_host\":\"Pods on {{host}}\",\"pods_on_this_computer\":\"Pods on this computer\",\"pr_state_draft\":\"draft\",\"region\":\"Region\",\"remove_host_desc\":\"Deletes the machine and all on it. Cannot be undone.\",\"remove_host_failed\":\"Could not remove the host\",\"remove_host_name\":\"Remove host {{name}}\",\"remove_key\":\"Remove key\",\"replace_key\":\"Replace key\",\"save\":\"Save\",\"set_up\":\"Set up\",\"sign_in_api_key\":\"Kiro API key\",\"sign_in_failed\":\"Could not save the pod sign-in\",\"sign_in_help\":\"The key is kept and never shown again.\",\"sign_in_host\":\"This computer's sign-in\",\"sign_in_saved\":\"Pod sign-in saved\",\"sign_in_unavailable\":\"Pod sign-in could not be read\",\"size\":\"Size\",\"stage_merged\":\"Merged\",\"stage_not_built\":\"Not built\",\"stage_ready\":\"Ready\",\"stage_ready_hint\":\"Built: start a pod\",\"stage_running\":\"Running\",\"stage_unhealthy\":\"Unhealthy\",\"start_pod\":\"Start pod\",\"this_computer\":\"This computer\",\"host_pods_one\":\"{{n}} pod\",\"host_pods_other\":\"{{n}} pods\",\"sync_timed_out\":\"Timed out after 30 min\",\"prune_not_processed\":\"Not processed\",\"logs_empty\":\"(empty)\",\"notes\":\"Notes\",\"pr_number_state\":\"#{{number}} {{state}}\",\"notes_count_one\":\"{{n}} note\",\"notes_count_other\":\"{{n}} notes\",\"host_cancelled\":\"Cancelled\",\"host_failed\":\"Failed\",\"host_label\":\"Name (optional)\",\"host_launch_started\":\"Launch started (~10 min)\",\"host_limit_reached\":\"Host limit reached. Remove one first.\",\"host_needs_sign_in\":\"Waiting for your sign-in\",\"host_removed_when\":\"removed {{when}}\",\"host_removing\":\"Removing {{name}}\",\"host_stopped\":\"Stopped\",\"hosts_need_newer\":\"Hosts need a newer Kiro Crew\",\"hosts_not_approved\":\"Approve Dev Fleet's new access in Apps.\",\"lifetime_hours\":\"Lifetime (hours)\",\"profile_registered\":\"Profile {{name}} registered\",\"profiles_cannot_list\":\"Needs AWS CLI v2 to list profiles\",\"profiles_unavailable\":\"AWS profiles could not be read\",\"region_placeholder\":\"The profile's region\",\"register_profile_failed\":\"Could not register the profile\",\"remove_host\":\"Delete machine\",\"sign_in_needs_newer\":\"Needs a newer Kiro Crew\",\"sign_in_not_approved\":\"Approve Dev Fleet's new access in Apps.\",\"step_connect\":\"Connecting\",\"step_preflight\":\"Checking\",\"step_provision\":\"Provisioning\",\"step_signin\":\"Signing in\",\"host_up_unsigned\":\"Up, not signed in\",\"host_sign_in_with_key\":\"Sign in with API key\",\"pod_open_forward\":\"{{name}} opened on {{host}} (2 h link)\",\"pod_starting_on_host\":\"Starting {{name}} on {{host}} ({{commit}})\",\"pod_dirty_not_shipped\":\"Uncommitted changes in {{name}} not shipped\",\"remote_phase\":\"On {{host}}: {{phase}}\",\"remote_failed\":\"The pod did not start.\",\"host_removing_state\":\"Removing\",\"host_removal_failed\":\"Removal failed\",\"host_removal_retry\":\"tries: {{n}}\",\"host_pods_of_max\":\"{{n}} of {{max}} pods\",\"host_pod_limit\":\"Host full ({{n}} of {{max}} pods)\",\"remote_link_open\":\"Link open, closes {{when}}\",\"close_link\":\"Close link\",\"link_closed\":\"Link to {{name}} closed\",\"host_not_ready_note\":\"{{host}} is not online yet.\",\"pods_limits_not_enforced\":\"No pod limits\",\"pods_unreadable\":\"Pods could not be read: {{reason}}\",\"host_pods_unknown\":\"pods unknown\",\"machine_name\":\"Machine name\",\"machine_name_after\":\"Machine name, after {{prefix}}\",\"machine_name_rule\":\"After {{prefix}}, up to {{max}} characters\",\"machine_name_none_fits\":\"No name fits this lane\",\"host_failed_note\":\"{{host}} failed. Remove it in the rail.\",\"pod_process_died\":\"Process died\",\"pod_process_died_hint\":\"Crashed or killed. Start pod restarts it.\",\"host_code_help\":\"Enter this code on the sign-in page.\",\"host_code_open\":\"Open sign-in page\",\"host_code_new\":\"Show a new code\",\"host_code_signed_in\":\"Already signed in.\",\"host_code_not_waiting\":\"No sign-in pending.\",\"host_code_unreadable\":\"No code returned.\",\"host_code_settings\":\"Remote Crew settings\",\"host_sign_in_legend\":\"Sign in to Kiro\",\"host_sign_in_with_code\":\"Sign in with a code\",\"host_sign_in_skip\":\"Leave signed out\",\"no_aws_profiles_anywhere\":\"No AWS profiles. Run aws configure first.\",\"pod_state_unknown\":\"State unknown\",\"pod_state_unknown_hint\":\"Pods could not be read\",\"sign_in_in_effect\":\"in effect\",\"sign_in_key_works\":\"Works\",\"sign_in_key_missing\":\"No key saved\",\"sign_in_host_works\":\"Works\",\"sign_in_host_needs\":\"Needs sign-in and the preview\",\"new_pod_from_source\":\"New pod from a source\",\"source_help\":\"Starts on {{host}}.\",\"source_search\":\"Branch, #PR or commit\",\"source_choose\":\"Source\",\"source_use_typed\":\"Use {{text}}\",\"source_group_channels\":\"Channels\",\"source_group_insider\":\"Insider versions\",\"source_group_stable\":\"Stable versions\",\"source_group_lts\":\"LTS versions\",\"source_group_configured\":\"Configured channels\",\"source_group_prs\":\"Open pull requests\",\"source_group_branches\":\"Branches\",\"source_main_sub\":\"newest commit, {{commit}}\",\"source_nightly_sub\":\"main at {{commit}}, built {{built}}\",\"source_newest\":\"newest: {{version}}\",\"source_channel_pinned\":\"{{label}}: pinned commit\",\"source_channel_empty\":\"no version listed\",\"source_channel_skipped\":\"Channel skipped: {{reason}}\",\"source_owner_only_remote\":\"Owner only (remote {{remote}})\",\"source_pr_by\":\"by {{author}}\",\"source_fork\":\"Fork\",\"source_fork_confirm\":\"Fork #{{number}} by {{author}} at {{commit}} runs here as you. Start anyway.\",\"source_fork_no_head\":\"The head commit of #{{number}} could not be read, so it cannot start.\",\"source_more_rows\":\"{{n}} more: type to narrow\",\"source_older\":\"Older: type a version, e.g. stable:0.9.0\",\"source_no_gh\":\"Sign in to gh to list pull requests\",\"source_reset_needed\":\"A Windows pod cannot restart. Updating it deletes its data.\",\"source_reset_go\":\"Delete its data and restart\",\"source_list_failed\":\"Could not list sources\",\"source_stop_after\":\"Stop after\",\"source_stop_worktree\":\"Worktree only\",\"source_stop_build\":\"Build, do not start\",\"source_stop_start\":\"Build and start\",\"source_remote_builds\":\"{{host}} builds it\",\"source_existing\":\"Updates {{name}}, fast-forward only\",\"source_build_note\":\"Not the shipped build\",\"source_start\":\"Build and start\",\"source_build\":\"Build\",\"source_make_worktree\":\"Create the worktree\",\"source_update_rebuild\":\"Update and rebuild\",\"source_start_failed\":\"Could not start\",\"source_steps\":\"Steps\",\"source_job_head\":\"{{source}} on {{host}}\",\"source_step_resolve\":\"Find the commit\",\"source_step_fetch\":\"Fetch it\",\"source_step_worktree\":\"Worktree\",\"source_step_build\":\"Build\",\"source_step_start\":\"Start the pod\",\"source_state_pending\":\"waiting\",\"source_state_active\":\"running\",\"source_state_done\":\"done\",\"source_state_skipped\":\"skipped\",\"source_state_failed\":\"failed\",\"source_done_up\":\"Pod {{name}} is up.\",\"source_done_stopped\":\"{{name}} ready, not started\",\"source_ended_ok\":\"{{name}} is ready\",\"source_moved\":\"{{name}} moved: {{at}} → {{now}}\",\"source_pull_rebuild\":\"Pull and rebuild\",\"sign_in_host_login\":\"This computer's Kiro Crew sign-in\",\"sign_in_reason_locked\":\"Locked by this build\",\"sign_in_reason_not_signed_in\":\"Sign in on this computer\",\"sign_in_reason_no_lend\":\"Approve in Apps\",\"sign_in_reason_not_allowed\":\"Save to turn on\",\"sign_in_reason_unknown\":\"Not working\",\"host_code_lapsed\":\"Code expired\",\"host_code_left\":\"{{n}} s left\",\"host_code_ran_out\":\"Code expired\",\"host_pod_key_sent\":\"pod key sent\",\"host_pods_signed_in_too\":\"Pods on it signed in too\",\"host_pods_not_signed_in\":\"Pods on it not signed in\",\"pod_problem_locked\":\"Signed out: locked by this build\",\"pod_problem_not_allowed\":\"Signed out: choose a pod sign-in\",\"pod_problem_no_lend_grant\":\"Signed out: approve in Apps\",\"pod_problem_no_host_gateway\":\"Signed out: restart once Kiro Crew runs\",\"pod_problem_host_not_signed_in\":\"Signed out: sign in on this computer\",\"sign_in_not_set_up\":\"Not set up\",\"sign_in_old_host_on\":\"Not set up: works only with the preview on.\",\"sign_in_old_host_off\":\"Not set up: pods start signed out.\",\"sign_in_open_apps\":\"Open Dev Fleet in Apps\",\"sign_in_recheck\":\"Check again\",\"host_elapsed_min\":\"{{n}} min\",\"host_state_step\":\"{{state}}: {{step}}, {{elapsed}}\",\"host_state_step_only\":\"{{state}}: {{step}}\",\"reason_details\":\"Details\",\"remote_row_clean\":\"nothing left behind\",\"remote_row_commit\":\"shipped {{commit}}\",\"remote_row_dirty\":\"uncommitted not shipped\",\"remote_row_phase\":\"phase: {{phase}}\",\"remote_stuck_job\":\"{{phase}} for {{n}} min; host job stopped.\",\"remote_stuck_phase\":\"{{phase}} for {{n}} min, no change.\",\"remote_stuck_title\":\"Pod may be stuck\",\"pods_limits_tip\":\"No systemd here: memory, CPU and task limits are off, and a crashed pod stays down.\",\"source_build_tip\":\"Reports the next version and a source build, and uses this computer's engine.\",\"host_removing_for\":\"Removing, {{n}} s\",\"remote_job_gone\":\"Host job ended.\",\"remote_phase_timed_out\":\"Step timed out.\",\"remote_job_stopped\":\"Host job stopped.\",\"already_running\":\"Already running\",\"already_stopped\":\"Already stopped\",\"recorded_for_next_boot\":\"Left running; applies at next start\",\"already_gone\":\"Already removed\",\"provision_elsewhere\":\"Building elsewhere\",\"live_changed_elsewhere\":\"Changed elsewhere\",\"add_host_billed\":\"Billed machine in your account\",\"host_count_of_max\":\"{{live}} of {{max}}\",\"removed_after_h\":\"removed after {{hours}} h\",\"hours_short\":\"{{n}} h\",\"host_options\":\"Options\",\"profile_new\":\"new\",\"pod_reading\":\"Reading\",\"pod_sign_in_host\":\"Host sign-in\",\"pod_sign_in_api_key\":\"API key\",\"pod_sign_in_host_login\":\"This computer\",\"pod_sign_in_none\":\"Signed out\",\"host_nothing_created\":\"Nothing created\",\"host_forget\":\"Forget\",\"host_forget_at\":\"Forget {{when}}\",\"host_may_remain\":\"These may still cost money.\",\"host_not_forgotten\":\"Not forgotten\",\"host_removal_next\":\"next {{when}}\",\"checkout_set_label\":\"Choose the checkout\",\"host_removing_note\":\"{{host}} is being removed.\",\"host_removal_failed_note\":\"Removing {{host}} failed; it is retried.\",\"pod_host_removing\":\"Host being removed\",\"remote_sent\":\"Sent {{size}}, {{s}} s\",\"remote_sent_thin\":\"thin pack\",\"remote_sent_whole\":\"whole pack\",\"remote_sent_nothing\":\"Already on the host\",\"remote_sent_public\":\"From public main\",\"remote_pack_whole\":\"Sent whole: objects missing here.\",\"change\":\"Change\",\"checkout_path\":\"Path\",\"checkout_env_override\":\"KIROCREW_DEVFLEET_REPO overrides this.\",\"checkout_own_risk\":\"Runs Kiro Crew: Pull+Build there rebuilds it.\",\"fetch_bases_offer\":\"Fetch and send smaller next time\",\"fetch_bases_what\":\"{{n}} versions, ~{{mib}} MiB\",\"fetch_bases_on\":\"Fetch first: on\",\"turn_off\":\"Turn off\",\"nothing_sent\":\"Nothing sent\",\"sent_size\":\"Sent {{size}}\",\"rebuilding\":\"Rebuilding\",\"new_machine\":\"New machine\",\"existing_machine\":\"Existing machine\",\"ssh_destination\":\"SSH destination\",\"ssh_destination_placeholder\":\"alias or user@host\",\"ssh_port\":\"Port\",\"can_run_pods\":\"Can run pods\",\"cannot_run_pods\":\"Cannot run pods\",\"run_in_terminal\":\"Run in your terminal\",\"copy\":\"Copy\",\"key_not_checked_details\":\"Your ssh configuration does not check this host's key.\",\"not_ready\":\"Not ready\",\"detach_host_name\":\"Detach {{name}}\",\"detach_keeps\":\"The machine and its files stay.\",\"also_delete_pods_folder\":\"Also delete the host pods folder\",\"detach\":\"Detach\",\"host_detached\":\"{{name}} detached\",\"host_other_app\":\"Attached for another app\",\"attach_user_tip\":\"Waiting for the SSH user\",\"pod_sign_in_differs_tip\":\"Pods are set to {{mode}}\",\"key_remove_pending\":\"Key removal pending\",\"key_acknowledge\":\"Let it receive the key\",\"owner_must_read\":\"The machine's owner must confirm:\",\"provider\":\"Provider\",\"billed_for\":\"Billed: {{what}}\",\"size_vcpu\":\"{{n}} vCPU\",\"size_gb\":\"{{n}} GB\",\"inferred_not_fetched\":\"Nothing is fetched or changed until you choose it.\",\"not_fetched\":\"not fetched\",\"host_attached\":\"Machine attached\",\"host_attached_no_pods\":\"Machine attached; it cannot run pods yet\",\"detach_stops_pods_one\":\"Its pod there stops.\",\"detach_stops_pods_other\":\"Its {{count}} pods there stop.\",\"host_failed_still_bills\":\"Still runs and bills until removed\",\"host_not_listed\":\"This host is not in the list now.\"},\"coreNotices\":{\"attach_notice\":\"A pod there runs as {{user}} and can read and change that user's files.\",\"attach_key_notice\":\"A pod there runs as {{user}}, can read and change that user's files, and receives the pods' Kiro API key.\"}}")
	},
	es: {
		api: { "client": {
			"proxy_challenge_reload": "El proxy de acceso rechazó la solicitud. Recarga la pestaña.",
			"server_temporarily_unavailable_http_status": "Servidor no disponible (HTTP {{status}})"
		} },
		apps: {
			"backend": {
				"restart_exhausted_message_many": "Reinicio fallido {{count}} veces. Apaga y enciende {{app}}.",
				"restart_exhausted_message_one": "Reinicio fallido {{count}} vez. Apaga y enciende {{app}}.",
				"restart_exhausted_message_other": "Reinicio fallido {{count}} veces. Apaga y enciende {{app}}.",
				"restart_exhausted_title": "{{app}} no consigue reiniciarse"
			},
			"devFleet": { "manifest": {
				"display_name": "Dev Fleet",
				"page_label": "Dev Fleet"
			} }
		},
		pages: /* @__PURE__ */ JSON.parse("{\"devFleetPage\":{\"applies_the_last_pull_build_the_dashboard_will_b\":\"Aplica el último Pull+Build. La página se reconecta.\",\"backend_unavailable\":\"Backend no disponible\",\"branch\":\"Rama:\",\"build_finished_restarting_gateway\":\"Compilado. Reiniciando…\",\"build_pending\":\"compilación pendiente\",\"build_pending_restart_gateway_to_apply_kirocrew\":\"Reinicia el gateway para aplicar\",\"building\":\"Compilando…\",\"built_but_pods_cannot_run_on_this_host_preview_i\":\"Compilado; aquí no corren pods\",\"cancel\":\"Cancelar\",\"cancel_staged_cutover\":\"Cancelar el cambio preparado\",\"cancel_staged_cutover_2\":\"¿Cancelar el cambio preparado?\",\"cannot_remove_the_main_worktree\":\"No se puede eliminar el worktree principal\",\"cannot_resolve_worktree_path_for_name\":\"Sin ruta para {{name}}\",\"close\":\"Cerrar\",\"closed_has_unmerged_commits\":\"Cerrado, commits fuera de main\",\"closed_pr_not_on_main_hint\":\"Cerrado, sin fusionar: quitarlo lo borra para siempre.\",\"collapse\":\"Contraer\",\"commits\":\"Commits:\",\"commits_behind_main_2_many\":\"{{count}} commits por detrás de main\",\"commits_behind_main_2_one\":\"{{count}} commit por detrás de main\",\"commits_behind_main_2_other\":\"{{count}} commits por detrás de main\",\"confirm\":\"Confirmar\",\"conflicts_aborted\":\"Conflictos — cancelado\",\"create_release_worktree\":\"Worktree de la última estable\",\"created_recently\":\"creado recientemente\",\"current_step\":\"paso actual\",\"cutover_staged_run_cmd_to_finish_or_cancel\":\"En vivo tras `{{cmd}}`, o cancela en el menú\",\"cutover_staged_run_the_restart_command_to_finish\":\"En vivo tras `{{cmd}}`\",\"delete_anyway\":\"Eliminar de todos modos\",\"design_docs\":\"Documentos de diseño:\",\"dev_fleet\":\"Flota de desarrollo\",\"discard_untracked_files\":\"También borra {{count}} archivos sin seguimiento: {{files}}\",\"discovery_error\":\"Error de detección\",\"disk\":\"Disco:\",\"disk_usage_unavailable\":\"Uso de disco no disponible\",\"disk_worktrees\":\"Disco (worktrees)\",\"dismiss\":\"Descartar\",\"dismiss_sync_status\":\"Descartar el estado de sincronización\",\"empty_worktree_cannot_be_undone\":\"Vacío. No se puede deshacer.\",\"expand\":\"Expandir\",\"failed\":\"Falló\",\"failed_to_load_logs\":\"No se pudieron cargar los registros\",\"fetches_latest_main_and_replays_refused_if_dirty\":\"Reaplica sobre el main más reciente. Aborta si hay conflicto.\",\"filter_worktrees\":\"Filtrar worktrees…\",\"filter_worktrees_2\":\"Filtrar worktrees\",\"finished\":\"Finalizado\",\"force_remove\":\"Forzar eliminación de {{name}}\",\"force_remove_confirm_desc_many\":\"Borra el trabajo sin fusionar de {{count}} worktrees. No se puede deshacer.\",\"force_remove_confirm_desc_one\":\"Borra el trabajo sin fusionar de {{count}} worktree. No se puede deshacer.\",\"force_remove_confirm_desc_other\":\"Borra el trabajo sin fusionar de {{count}} worktrees. No se puede deshacer.\",\"force_remove_confirm_title\":\"¿Forzar la eliminación de los worktrees?\",\"force_remove_warning\":\"Quitar borra el trabajo sin fusionar para siempre.\",\"gateway_did_not_come_back_within_60s_reload_the\":\"El gateway no volvió en 60 s. Recarga la página.\",\"gateway_restarted_mid_sync_run_lost_check_git_st\":\"El gateway se reinició durante el sync. Repite Pull+Build.\",\"git_status_failed\":\"git status falló\",\"has_unmerged_work_removing_deletes_permanently\":\"Trabajo sin fusionar: quitarlo lo borra.\",\"hide_legacy_worktrees\":\"Ocultar {{n}} worktrees heredados\",\"hide_logs\":\"Ocultar los registros\",\"issues\":\"Issues:\",\"keep_cutover\":\"Mantener el cambio\",\"keeps_name_the_live_target_and_discards_the_stag\":\"“{{name}}” sigue activo; se descarta el cambio a “{{staged}}”.\",\"keeps_the_live_checkout_the_live_target_and_disc\":\"Descarta el cambio a {{staged}}\",\"keeps_this_checkout_the_live_target_and_discards\":\"Descarta el cambio a “{{staged}}”\",\"kept\":\"Conservados\",\"kept_discard_untracked_hint\":\"Marcar una fila de borrador borra sus archivos.\",\"kept_force_hint\":\"Marca para forzar: borra trabajo sin fusionar.\",\"legacy_worktrees_hidden_show\":\"{{n}} worktrees heredados ocultos · Mostrar\",\"live\":\"activo\",\"live_checkout_changed_to_name\":\"Activo: “{{name}}”\",\"live_state_unknown\":\"Estado en vivo no disponible\",\"live_state_unknown_help\":\"Checkout activo desconocido. Pregunta antes de activar.\",\"live_unverified\":\"¿activo?\",\"load_pod_logs\":\"Cargar los registros del pod\",\"loading\":\"Cargando…\",\"log\":\"registro ▴\",\"log_2\":\"registro ▾\",\"main\":\"· main\",\"make_live\":\"Activar\",\"make_live_failed\":\"Error al activar\",\"make_name_live\":\"¿Activar “{{name}}”?\",\"make_live_runs_path\":\"El próximo inicio usa {{path}}.\",\"marked_live_but_this_install_cant_confirm_it\":\"Instalación empaquetada: sin confirmar\",\"more_actions\":\"Más acciones\",\"no_candidates_found\":\"No se encontraron candidatos.\",\"no_checkout_found\":\"No se encontró ningún checkout de {{productName}}\",\"no_commits_stale\":\"sin commits, obsoleto\",\"no_venv_ui_build_yet_provision_builds_this_workt\":\"Sin compilar: Aprovisionar lo compila\",\"no_worktrees_found\":\"No se encontraron worktrees\",\"nothing_selected\":\"No hay nada seleccionado\",\"nothing_to_prune\":\"No hay nada que purgar\",\"nothing_under_the_worktrees_root_yet\":\"Aún no hay worktrees\",\"open\":\"Abrir\",\"orphan_pods_label\":\"Homes de pods huérfanos: {{value}}\",\"parked_on_branch\":\"Detenido en {{branch}}\",\"pending\":\"Pendiente\",\"pod_cpu\":\"CPU: {{value}}\",\"pod_cpu_usage\":\"Uso de CPU del pod\",\"pod_home_disk\":\"Disco de homes de pods: {{value}}\",\"pod_home_size\":\"Home del pod: {{value}}\",\"pod_homes_left_on_disk_with_no_live_pod\":\"Homes de pod sin pod\",\"pod_memory\":\"Memoria: {{value}}\",\"pod_memory_of_ceiling\":\"Memoria usada / límite\",\"pod_running_on\":\"Pod: en ejecución en :\",\"pod_start_failed\":\"Error al iniciar el pod\",\"pod_task_chip_many\":\"{{n}} tareas\",\"pod_task_chip_one\":\"{{n}} tarea\",\"pod_task_chip_other\":\"{{n}} tareas\",\"pod_task_count\":\"Tareas del pod\",\"pod_tasks\":\"Tareas: {{value}}\",\"pod_up_name\":\"Pod activo: {{name}}\",\"pods_are_unavailable_on_this_host\":\"Pods no disponibles aquí\",\"pr\":\"PR:\",\"pr_closed_but_branch_has_newer_commits\":\"Cerrado, commits nuevos\",\"pr_closed_but_verification_unavailable_retry\":\"PR cerrado, sin verificar: reintenta\",\"pr_closed_not_on_main\":\"PR cerrado — no está en main\",\"pr_closed_uncommitted_changes\":\"PR cerrado — cambios sin confirmar\",\"pr_merged\":\"PR fusionado\",\"pr_merged_but_new_commits_pushed_after_merge\":\"Fusionado, luego commits nuevos\",\"pr_merged_but_verification_unavailable_retry\":\"PR fusionado, sin verificar: reintenta\",\"pr_merged_safe_to_remove_runs_git_worktree_remov\":\"PR fusionado: se puede quitar. No se puede deshacer.\",\"pr_merged_uncommitted_changes\":\"PR fusionado, cambios sin confirmar\",\"pr_open_or_unmerged_commits\":\"PR abierto o commits sin fusionar\",\"pr_state_closed\":\"cerrada\",\"pr_state_merged\":\"fusionada\",\"pr_state_open\":\"abierta\",\"protected_worktree\":\"Protegido: main o activo\",\"provision\":\"Aprovisionar\",\"provision_failed\":\"Error en el aprovisionamiento\",\"provision_failed_exit_code\":\"Error en el aprovisionamiento (salida {{code}})\",\"provision_failed_status\":\"Error en el aprovisionamiento ({{status}})\",\"provision_failed_to_start\":\"No se pudo iniciar el aprovisionamiento\",\"provision_polling_timed_out_check_pod_logs\":\"Aprovisionamiento agotado. Revisa los logs del pod.\",\"provision_timed_out\":\"Se agotó el tiempo de espera del aprovisionamiento\",\"provisioned\":\"Aprovisionado\",\"provisioning\":\"Aprovisionando\",\"prune_complete\":\"Purga completada\",\"prune_failed_count_many\":\"Purga: {{count}} con error\",\"prune_failed_count_one\":\"Purga: {{count}} con error\",\"prune_failed_count_other\":\"Purga: {{count}} con error\",\"prune_failed_to_start\":\"No se pudo iniciar la purga\",\"prune_merged\":\"Purgar fusionados\",\"prune_preview_failed\":\"Error en la vista previa de la purga\",\"prune_worktrees\":\"Purgar worktrees\",\"pruned_worktrees_many\":\"Se purgaron {{count}} worktrees\",\"pruned_worktrees_one\":\"Se purgó {{count}} worktree\",\"pruned_worktrees_other\":\"Se purgaron {{count}} worktrees\",\"pruned_worktrees_some_failed_many\":\"Se purgaron {{count}} worktrees ({{failed}} con error)\",\"pruned_worktrees_some_failed_one\":\"Se purgó {{count}} worktree ({{failed}} con error)\",\"pruned_worktrees_some_failed_other\":\"Se purgaron {{count}} worktrees ({{failed}} con error)\",\"pruning_worktrees\":\"Purgando worktrees\",\"pull_build_2\":\"Pull+Compilar\",\"pull_build_failed\":\"Error en Pull+Compilar\",\"pull_build_failed_exit_code_detail\":\"Error en Pull+Compilar (salida {{code}}): {{detail}}\",\"pull_build_failed_to_start\":\"No se pudo iniciar Pull+Compilar\",\"pull_build_main\":\"Pull + Compilar main\",\"pulls_main_and_rebuilds_6_min_does_not_restart\":\"Trae main y compila (~6 min). Sin reinicio.\",\"pulls_main_rebuilds_then_restarts_keep_page_open\":\"Trae main, compila (~6 min) y reinicia.\",\"purpose\":\"Propósito:\",\"qa_pod_is_running_but_failing_its_health_check\":\"En marcha, falla la comprobación\",\"qa_pod_is_running_click_open_to_use_it\":\"En marcha: Abrir para usarlo\",\"qa_video\":\"QA + video\",\"rebase\":\"Rebase\",\"rebase_conflicts\":\"Conflictos de rebase\",\"rebase_failed\":\"Error en el rebase\",\"rebase_name\":\"¿Hacer rebase de “{{name}}”?\",\"rebase_onto_main\":\"Rebase sobre la rama base\",\"rebased_head\":\"Rebase completado (HEAD {{head}})\",\"refresh\":\"Actualizar\",\"refresh_fleet\":\"Actualizar la flota\",\"remove\":\"Eliminar\",\"remove_closed_pr\":\"Quitar (PR cerrado)\",\"remove_name\":\"¿Eliminar “{{name}}”?\",\"remove_selected\":\"Eliminar seleccionados\",\"removed\":\"Eliminado\",\"removed_name\":\"Se eliminó {{name}}\",\"removes_worktrees_and_stops_pods_cannot_be_undon\":\"Elimina los worktrees y detiene los pods. No se puede deshacer.\",\"removing\":\"Eliminando\",\"repoint_the_live_gateway_at_this_worktree_restar\":\"Ejecutar el gateway activo desde aquí (reinicia)\",\"repoint_the_live_gateway_back_at_main_restarts_t\":\"Ejecutar el gateway activo desde main (reinicia)\",\"restart\":\"Reiniciar\",\"restart_failed\":\"Error al reiniciar\",\"restart_waits_for_removal\":\"Hay una eliminación en curso. Reintenta después.\",\"restart_gateway\":\"Reiniciar el gateway\",\"restart_gateway_2\":\"¿Reiniciar el gateway?\",\"restart_gateway_to_apply_the_new_build\":\"reinicia para aplicar\",\"restart_pending\":\"Reinicio pendiente\",\"restart_pod\":\"Reiniciar el pod\",\"restarted_name\":\"Se reinició {{name}}\",\"restarting_completes_the_pending_cutover_boots\":\"Reinicia en “{{staged}}”, no en el checkout actual.\",\"restarting_reconnecting\":\"Reiniciando — reconectando…\",\"rows_count_many\":\"{{n}} filas\",\"rows_count_one\":\"{{n}} fila\",\"rows_count_other\":\"{{n}} filas\",\"rows_filtered_count_many\":\"{{shown}} / {{n}} filas\",\"rows_filtered_count_one\":\"{{shown}} / {{n}} fila\",\"rows_filtered_count_other\":\"{{shown}} / {{n}} filas\",\"scanning_merged\":\"Buscando fusionados…\",\"select\":\"Seleccionar {{name}}\",\"sort_behind\":\"Orden: detrás\",\"sort_name\":\"Orden: nombre\",\"sort_recent\":\"Orden: recientes\",\"sort_status\":\"Orden: estado\",\"sort_worktrees\":\"Ordenar worktrees\",\"stages_name_as_the_live_target_to_finish_the_undo\":\"Usa “{{name}}” tras ejecutar `{{cmd}}`.\",\"stages_the_code_behind_the_live_dashboard_manual\":\"Activo tras `{{cmd}}`. Requiere un worktree compilado.\",\"start\":\"Iniciar\",\"starting\":\"iniciando…\",\"starting_pod_for_name_can_take_1_min\":\"Iniciando {{name}}… (~1 min)\",\"stop_pod\":\"Detener el pod\",\"stopped_name\":\"Se detuvo {{name}}\",\"stopping_pod\":\"Deteniendo el pod\",\"swaps_the_code_behind_the_live_dashboard_to_this\":\"Reinicia el gateway en este worktree. Requiere compilación.\",\"switches_the_live_dashboard_back_to_name_and_restarts\":\"Reinicia el gateway en “{{name}}”.\",\"sync_progress\":\"Progreso de la sincronización\",\"synced\":\"Sincronizado\",\"synced_restart_gateway_to_apply_the_new_build\":\"Sincronizado. Reinicia para aplicar.\",\"syncing\":\"Sincronizando\",\"the_live_gateway_on_this_port_runs_from_this_che\":\"El gateway activo corre desde aquí\",\"the_primary_checkout_is_on_branch_not_base\":\"En {{branch}}, no {{base}}: Pull+Build rechazado\",\"the_primary_checkout_this_fleet_is_discovered_fr\":\"Checkout principal\",\"tickets\":\"Tickets:\",\"toggle_log\":\"Mostrar u ocultar el registro\",\"toggle_provision_log\":\"Mostrar u ocultar el registro de aprovisionamiento\",\"token_mint_failed\":\"Error al emitir el token\",\"total_disk_used_by_running_pod_homes\":\"Disco de los homes de pod\",\"uncommitted_changes\":\"cambios sin confirmar\",\"undo_make_live_failed\":\"No se pudo volver a la versión anterior del panel\",\"restore_installed_build\":\"Restaurar la compilación instalada\",\"live_target_pinned_notice\":\"El panel ejecuta un worktree, no la versión instalada.\",\"restore_installed_build_confirm_restart\":\"Reinicia el panel con la versión instalada. Tus worktrees se conservan.\",\"restore_installed_build_confirm_clear\":\"“Activar” quedó preparado y nunca se aplicó: nada se reinicia.\",\"restore_installed_build_confirm_manual\":\"Para terminar, ejecuta {{cmd}} en una terminal fuera de los worktrees.\",\"restore_installed_build_failed\":\"No se pudo restaurar la versión instalada\",\"restore_installed_build_stop_worktree\":\"Dejar de usar el worktree\",\"restore_installed_restart_pending\":\"El worktree sigue activo. Para terminar, ejecuta {{cmd}} fuera de los worktrees.\",\"undo_to_name\":\"Volver a {{name}}\",\"up_to_date_with_main\":\"actualizado con main\",\"verifying\":\"Verificando\",\"waiting_for_the_new_gateway_process_the_page_rel\":\"La página se recarga cuando vuelva.\",\"worktrees_created_under_a_previous_repository_na\":\"Creado con un nombre de repo antiguo\",\"add_host\":\"Añadir host\",\"add_host_failed\":\"No se pudo añadir el host\",\"api_key\":\"Clave de API\",\"api_key_removed\":\"Clave de API eliminada\",\"api_key_saved\":\"Hay una clave guardada.\",\"aws_profile\":\"Perfil de AWS\",\"branches\":\"Ramas\",\"host_kind\":\"Tipo de host\",\"host_online\":\"En línea\",\"host_starting\":\"Iniciando\",\"hosts\":\"Hosts\",\"hosts_unavailable\":\"No se pudieron leer los hosts\",\"no_aws_profiles\":\"Ningún perfil de AWS registrado\",\"no_branch_matches\":\"Sin coincidencias\",\"no_output_yet\":\"(aún sin salida)\",\"no_pod_running\":\"No hay ningún pod en ejecución.\",\"pod_sign_in\":\"Inicio de sesión de los pods\",\"pods_on_host\":\"Pods en {{host}}\",\"pods_on_this_computer\":\"Pods en este equipo\",\"pr_state_draft\":\"borrador\",\"region\":\"Región\",\"remove_host_desc\":\"Borra la máquina y todo lo que contiene. No se puede deshacer.\",\"remove_host_failed\":\"No se pudo eliminar el host\",\"remove_host_name\":\"Eliminar el host {{name}}\",\"remove_key\":\"Eliminar la clave\",\"replace_key\":\"Reemplazar la clave\",\"save\":\"Guardar\",\"set_up\":\"Configurar\",\"sign_in_api_key\":\"Clave de API de Kiro\",\"sign_in_failed\":\"No se pudo guardar el inicio de sesión de los pods\",\"sign_in_help\":\"Kiro Crew guarda la clave; no vuelve a mostrarse.\",\"sign_in_host\":\"Inicio de sesión de este equipo\",\"sign_in_saved\":\"Inicio de sesión de los pods guardado\",\"sign_in_unavailable\":\"No se pudo leer el inicio de sesión de los pods\",\"size\":\"Tamaño\",\"stage_merged\":\"Fusionada\",\"stage_not_built\":\"Sin compilar\",\"stage_ready\":\"Lista\",\"stage_ready_hint\":\"Compilado: inicia un pod\",\"stage_running\":\"En ejecución\",\"stage_unhealthy\":\"Con fallos\",\"start_pod\":\"Iniciar un pod\",\"this_computer\":\"Este equipo\",\"host_pods_one\":\"{{n}} pod\",\"host_pods_many\":\"{{n}} de pods\",\"host_pods_other\":\"{{n}} pods\",\"sync_timed_out\":\"Agotado tras 30 min\",\"prune_not_processed\":\"Sin procesar\",\"logs_empty\":\"(vacío)\",\"notes\":\"Avisos\",\"pr_number_state\":\"#{{number}} {{state}}\",\"notes_count_one\":\"{{n}} aviso\",\"notes_count_many\":\"{{n}} de avisos\",\"notes_count_other\":\"{{n}} avisos\",\"host_cancelled\":\"Cancelado\",\"host_failed\":\"Error\",\"host_label\":\"Nombre (opcional)\",\"host_launch_started\":\"Lanzamiento iniciado (~10 min)\",\"host_limit_reached\":\"Límite de hosts alcanzado. Quita uno primero.\",\"host_needs_sign_in\":\"Esperando tu inicio de sesión\",\"host_removed_when\":\"se quita {{when}}\",\"host_removing\":\"Quitando {{name}}\",\"host_stopped\":\"Detenido\",\"hosts_need_newer\":\"Los hosts requieren un Kiro Crew más nuevo\",\"hosts_not_approved\":\"Aprueba el nuevo acceso de Dev Fleet en Apps.\",\"lifetime_hours\":\"Duración (horas)\",\"profile_registered\":\"Perfil {{name}} registrado\",\"profiles_cannot_list\":\"Requiere AWS CLI v2 para listar perfiles\",\"profiles_unavailable\":\"No se pudieron leer los perfiles de AWS\",\"region_placeholder\":\"La región del perfil\",\"register_profile_failed\":\"No se pudo registrar el perfil\",\"remove_host\":\"Eliminar máquina\",\"sign_in_needs_newer\":\"Requiere un Kiro Crew más nuevo\",\"sign_in_not_approved\":\"Aprueba el nuevo acceso de Dev Fleet en Apps.\",\"step_connect\":\"Conectando\",\"step_preflight\":\"Comprobando\",\"step_provision\":\"Aprovisionando\",\"step_signin\":\"Iniciando sesión\",\"host_up_unsigned\":\"En marcha, sin sesión iniciada\",\"host_sign_in_with_key\":\"Iniciar sesión con clave de API\",\"pod_open_forward\":\"{{name}} abierto en {{host}} (enlace 2 h)\",\"pod_starting_on_host\":\"Iniciando {{name}} en {{host}} ({{commit}})\",\"pod_dirty_not_shipped\":\"Cambios sin confirmar de {{name}} no enviados\",\"remote_phase\":\"En {{host}}: {{phase}}\",\"remote_failed\":\"El pod no se inició.\",\"host_removing_state\":\"Quitando\",\"host_removal_failed\":\"Error al quitar\",\"host_removal_retry\":\"intentos: {{n}}\",\"host_pods_of_max\":\"{{n}} de {{max}} pods\",\"host_pod_limit\":\"Host lleno ({{n}} de {{max}} pods)\",\"remote_link_open\":\"Enlace abierto, se cierra {{when}}\",\"close_link\":\"Cerrar enlace\",\"link_closed\":\"Enlace a {{name}} cerrado\",\"host_not_ready_note\":\"{{host}} aún no está en línea.\",\"pods_limits_not_enforced\":\"Sin límites de pod\",\"pods_unreadable\":\"No se pudieron leer los pods: {{reason}}\",\"host_pods_unknown\":\"pods desconocidos\",\"machine_name\":\"Nombre de la máquina\",\"machine_name_after\":\"Nombre de la máquina, después de {{prefix}}\",\"machine_name_rule\":\"Tras {{prefix}}, hasta {{max}} caracteres\",\"machine_name_none_fits\":\"Ningún nombre sirve para esta vía\",\"host_failed_note\":\"{{host}} falló. Quítalo en la barra lateral.\",\"pod_process_died\":\"El proceso terminó\",\"pod_process_died_hint\":\"Se cayó o se detuvo. Iniciar pod lo reinicia.\",\"host_code_help\":\"Introduce este código en la página de inicio de sesión.\",\"host_code_open\":\"Abrir página de inicio de sesión\",\"host_code_new\":\"Mostrar un código nuevo\",\"host_code_signed_in\":\"Ya inició sesión.\",\"host_code_not_waiting\":\"Ningún inicio de sesión pendiente.\",\"host_code_unreadable\":\"No se recibió código.\",\"host_code_settings\":\"Ajustes de Remote Crew\",\"host_sign_in_legend\":\"Iniciar sesión en Kiro\",\"host_sign_in_with_code\":\"Iniciar sesión con un código\",\"host_sign_in_skip\":\"Dejar sin sesión\",\"no_aws_profiles_anywhere\":\"Sin perfiles de AWS. Ejecuta antes aws configure.\",\"pod_state_unknown\":\"Estado desconocido\",\"pod_state_unknown_hint\":\"No se pudieron leer los pods\",\"sign_in_in_effect\":\"en uso\",\"sign_in_key_works\":\"Funciona\",\"sign_in_key_missing\":\"Sin clave\",\"sign_in_host_works\":\"Funciona\",\"sign_in_host_needs\":\"Requiere sesión y la vista previa\",\"new_pod_from_source\":\"Nuevo pod desde un origen\",\"source_help\":\"Se inicia en {{host}}.\",\"source_search\":\"Rama, #PR o commit\",\"source_choose\":\"Origen\",\"source_use_typed\":\"Usar {{text}}\",\"source_group_channels\":\"Canales\",\"source_group_insider\":\"Versiones Insider\",\"source_group_stable\":\"Versiones estables\",\"source_group_lts\":\"Versiones LTS\",\"source_group_configured\":\"Canales configurados\",\"source_group_prs\":\"Pull requests abiertas\",\"source_group_branches\":\"Ramas\",\"source_main_sub\":\"commit más reciente, {{commit}}\",\"source_nightly_sub\":\"main en {{commit}}, compilado {{built}}\",\"source_newest\":\"más reciente: {{version}}\",\"source_channel_pinned\":\"{{label}}: commit fijado\",\"source_channel_empty\":\"no hay versiones\",\"source_channel_skipped\":\"Canal omitido: {{reason}}\",\"source_owner_only_remote\":\"Solo el propietario (remoto {{remote}})\",\"source_pr_by\":\"de {{author}}\",\"source_fork\":\"Fork\",\"source_fork_confirm\":\"El fork #{{number}} de {{author}} ({{commit}}) corre como tú. Iniciar igual.\",\"source_fork_no_head\":\"No se pudo leer el commit de cabeza de #{{number}}; no puede iniciarse.\",\"source_more_rows\":\"{{n}} más: escribe para filtrar\",\"source_older\":\"Anteriores: escribe una versión, p. ej. stable:0.9.0\",\"source_no_gh\":\"Inicia sesión en gh para ver PRs\",\"source_reset_needed\":\"Un pod de Windows no puede reiniciarse. Actualizarlo borra sus datos.\",\"source_reset_go\":\"Borrar sus datos y reiniciar\",\"source_list_failed\":\"No se pudieron listar las fuentes\",\"source_stop_after\":\"Detener después de\",\"source_stop_worktree\":\"Solo el worktree\",\"source_stop_build\":\"Compilar, sin iniciar\",\"source_stop_start\":\"Compilar e iniciar\",\"source_remote_builds\":\"{{host}} lo compila\",\"source_existing\":\"Actualiza {{name}}, solo fast-forward\",\"source_build_note\":\"No es la versión publicada\",\"source_start\":\"Compilar e iniciar\",\"source_build\":\"Compilar\",\"source_make_worktree\":\"Crear el worktree\",\"source_update_rebuild\":\"Actualizar y recompilar\",\"source_start_failed\":\"No se pudo iniciar\",\"source_steps\":\"Pasos\",\"source_job_head\":\"{{source}} en {{host}}\",\"source_step_resolve\":\"Buscar el commit\",\"source_step_fetch\":\"Obtenerlo\",\"source_step_worktree\":\"Worktree\",\"source_step_build\":\"Compilar\",\"source_step_start\":\"Iniciar el pod\",\"source_state_pending\":\"en espera\",\"source_state_active\":\"en curso\",\"source_state_done\":\"hecho\",\"source_state_skipped\":\"omitido\",\"source_state_failed\":\"fallido\",\"source_done_up\":\"El pod {{name}} está en marcha.\",\"source_done_stopped\":\"{{name}} listo, sin iniciar\",\"source_ended_ok\":\"{{name}} está listo\",\"source_moved\":\"{{name}} se movió: {{at}} → {{now}}\",\"source_pull_rebuild\":\"Hacer pull y recompilar\",\"sign_in_host_login\":\"El inicio de sesión de Kiro Crew de este equipo\",\"sign_in_reason_locked\":\"Bloqueado por esta versión\",\"sign_in_reason_not_signed_in\":\"Inicia sesión en este equipo\",\"sign_in_reason_no_lend\":\"Aprueba en Apps\",\"sign_in_reason_not_allowed\":\"Guarda para activarlo\",\"sign_in_reason_unknown\":\"No funciona\",\"host_code_lapsed\":\"Código caducado\",\"host_code_left\":\"quedan {{n}} s\",\"host_code_ran_out\":\"Código caducado\",\"host_pod_key_sent\":\"clave de pod enviada\",\"host_pods_signed_in_too\":\"Sus pods también con sesión\",\"host_pods_not_signed_in\":\"Sus pods sin sesión\",\"pod_problem_locked\":\"Sin sesión: bloqueado por esta versión\",\"pod_problem_not_allowed\":\"Sin sesión: elige un inicio de sesión de pod\",\"pod_problem_no_lend_grant\":\"Sin sesión: aprueba en Apps\",\"pod_problem_no_host_gateway\":\"Sin sesión: reinicia cuando Kiro Crew funcione\",\"pod_problem_host_not_signed_in\":\"Sin sesión: inicia sesión en este equipo\",\"sign_in_not_set_up\":\"Sin configurar\",\"sign_in_old_host_on\":\"Sin configurar: solo con la vista previa activa.\",\"sign_in_old_host_off\":\"Sin configurar: los pods nuevos arrancan sin sesión.\",\"sign_in_open_apps\":\"Abrir Dev Fleet en Apps\",\"sign_in_recheck\":\"Volver a comprobar\",\"host_elapsed_min\":\"{{n}} min\",\"host_state_step\":\"{{state}}: {{step}}, {{elapsed}}\",\"host_state_step_only\":\"{{state}}: {{step}}\",\"reason_details\":\"Detalles\",\"remote_row_clean\":\"no queda nada sin enviar\",\"remote_row_commit\":\"enviado {{commit}}\",\"remote_row_dirty\":\"cambios sin confirmar no enviados\",\"remote_row_phase\":\"fase: {{phase}}\",\"remote_stuck_job\":\"{{phase}} desde hace {{n}} min; trabajo del host detenido.\",\"remote_stuck_phase\":\"{{phase}} desde hace {{n}} min, sin cambios.\",\"remote_stuck_title\":\"El pod puede estar atascado\",\"pods_limits_tip\":\"Sin systemd: los límites de memoria, CPU y tareas no aplican, y un pod caído no vuelve.\",\"source_build_tip\":\"Indica la siguiente versión y una compilación desde fuente, y usa el motor de este equipo.\",\"host_removing_for\":\"Quitando, {{n}} s\",\"remote_job_gone\":\"El trabajo del host terminó.\",\"remote_phase_timed_out\":\"Un paso tardó demasiado.\",\"remote_job_stopped\":\"Trabajo del host detenido.\",\"already_running\":\"Ya está en marcha\",\"already_stopped\":\"Ya está detenido\",\"recorded_for_next_boot\":\"Sigue en marcha; se aplica al próximo inicio\",\"already_gone\":\"Ya se quitó\",\"provision_elsewhere\":\"Se compila en otro lugar\",\"live_changed_elsewhere\":\"Cambiado en otro lugar\",\"add_host_billed\":\"Máquina facturada en tu cuenta\",\"host_count_of_max\":\"{{live}} de {{max}}\",\"removed_after_h\":\"se quita tras {{hours}} h\",\"hours_short\":\"{{n}} h\",\"host_options\":\"Opciones\",\"profile_new\":\"nuevo\",\"pod_reading\":\"Leyendo\",\"pod_sign_in_host\":\"Inicio del host\",\"pod_sign_in_api_key\":\"Clave de API\",\"pod_sign_in_host_login\":\"Este equipo\",\"pod_sign_in_none\":\"Sin sesión\",\"host_nothing_created\":\"Nada creado\",\"host_forget\":\"Olvidar\",\"host_forget_at\":\"Olvidar {{when}}\",\"host_may_remain\":\"Esto aún puede costar dinero.\",\"host_not_forgotten\":\"No se olvidó\",\"host_removal_next\":\"siguiente {{when}}\",\"checkout_set_label\":\"Elegir el checkout\",\"host_removing_note\":\"{{host}} se está quitando.\",\"host_removal_failed_note\":\"No se pudo quitar {{host}}. Kiro Crew lo reintenta.\",\"pod_host_removing\":\"Host en eliminación\",\"remote_sent\":\"Enviado {{size}}, {{s}} s\",\"remote_sent_thin\":\"paquete fino\",\"remote_sent_whole\":\"paquete entero\",\"remote_sent_nothing\":\"Ya está en el host\",\"remote_sent_public\":\"Desde main público\",\"remote_pack_whole\":\"Enviado entero: faltan objetos aquí.\",\"change\":\"Cambiar\",\"checkout_path\":\"Ruta\",\"checkout_env_override\":\"KIROCREW_DEVFLEET_REPO tiene prioridad.\",\"checkout_own_risk\":\"Ejecuta Kiro Crew: Pull+Build lo reconstruye.\",\"fetch_bases_offer\":\"Traer y enviar menos la próxima vez\",\"fetch_bases_what\":\"{{n}} versiones, ~{{mib}} MiB\",\"fetch_bases_on\":\"Traer antes: sí\",\"turn_off\":\"Desactivar\",\"nothing_sent\":\"Nada enviado\",\"sent_size\":\"{{size}} enviados\",\"rebuilding\":\"Reconstruyendo\",\"new_machine\":\"Máquina nueva\",\"existing_machine\":\"Máquina existente\",\"ssh_destination\":\"Destino SSH\",\"ssh_destination_placeholder\":\"alias o user@host\",\"ssh_port\":\"Puerto\",\"can_run_pods\":\"Puede ejecutar pods\",\"cannot_run_pods\":\"No puede ejecutar pods\",\"run_in_terminal\":\"Ejecuta en tu terminal\",\"copy\":\"Copiar\",\"key_not_checked_details\":\"Tu configuración de ssh no comprueba la clave de este host.\",\"not_ready\":\"No está listo\",\"detach_host_name\":\"Desconectar {{name}}\",\"detach_keeps\":\"Desconectar conserva máquina y archivos.\",\"also_delete_pods_folder\":\"Borrar también la carpeta de pods\",\"detach\":\"Desconectar\",\"host_detached\":\"{{name}} desconectado\",\"host_other_app\":\"Conectado para otra app\",\"attach_user_tip\":\"Esperando al usuario SSH\",\"pod_sign_in_differs_tip\":\"Los pods usan {{mode}}\",\"key_remove_pending\":\"Clave pendiente de borrar\",\"key_acknowledge\":\"Dejar que reciba la clave\",\"owner_must_read\":\"El propietario de la máquina debe confirmarlo:\",\"provider\":\"Proveedor\",\"billed_for\":\"Se factura: {{what}}\",\"size_vcpu\":\"{{n}} vCPU\",\"size_gb\":\"{{n}} GB\",\"inferred_not_fetched\":\"No se descarga ni cambia nada hasta que lo elijas.\",\"not_fetched\":\"sin descargar\",\"host_attached\":\"Máquina conectada\",\"host_attached_no_pods\":\"Máquina conectada, pero aún no puede ejecutar pods\",\"detach_stops_pods_one\":\"Su pod allí se detiene.\",\"detach_stops_pods_other\":\"Sus {{count}} pods allí se detienen.\",\"host_failed_still_bills\":\"La máquina sigue en marcha y cobrando hasta quitarla\",\"host_not_listed\":\"Este host no está en la lista ahora mismo.\",\"detach_stops_pods_many\":\"Sus {{count}} pods allí se detienen.\"},\"coreNotices\":{\"attach_notice\":\"Un pod allí se ejecuta como {{user}} y puede leer y cambiar los archivos de ese usuario.\",\"attach_key_notice\":\"Un pod allí se ejecuta como {{user}}, puede leer y cambiar los archivos de ese usuario y recibe la clave de API de Kiro de los pods.\"}}")
	},
	fr: {
		api: { "client": {
			"proxy_challenge_reload": "Le proxy d'accès a refusé la requête. Rechargez l'onglet.",
			"server_temporarily_unavailable_http_status": "Serveur indisponible (HTTP {{status}})"
		} },
		apps: {
			"backend": {
				"restart_exhausted_message_many": "Redémarrage échoué {{count}} fois. Désactivez puis réactivez {{app}}.",
				"restart_exhausted_message_one": "Redémarrage échoué {{count}} fois. Désactivez puis réactivez {{app}}.",
				"restart_exhausted_message_other": "Redémarrage échoué {{count}} fois. Désactivez puis réactivez {{app}}.",
				"restart_exhausted_title": "{{app}} n’arrive pas à redémarrer"
			},
			"devFleet": { "manifest": {
				"display_name": "Dev Fleet",
				"page_label": "Dev Fleet"
			} }
		},
		pages: /* @__PURE__ */ JSON.parse("{\"devFleetPage\":{\"applies_the_last_pull_build_the_dashboard_will_b\":\"Applique le dernier Pull+Build. La page se reconnecte.\",\"backend_unavailable\":\"Backend indisponible\",\"branch\":\"Branche :\",\"build_finished_restarting_gateway\":\"Construit. Redémarrage…\",\"build_pending\":\"build en attente\",\"build_pending_restart_gateway_to_apply_kirocrew\":\"Redémarrer la passerelle pour appliquer\",\"building\":\"Compilation…\",\"built_but_pods_cannot_run_on_this_host_preview_i\":\"Construit ; pas de pods ici\",\"cancel\":\"Annuler\",\"cancel_staged_cutover\":\"Annuler la bascule préparée\",\"cancel_staged_cutover_2\":\"Annuler la bascule préparée?\",\"cannot_remove_the_main_worktree\":\"Impossible de retirer le worktree principal\",\"cannot_resolve_worktree_path_for_name\":\"Aucun chemin pour {{name}}\",\"close\":\"Fermer\",\"closed_has_unmerged_commits\":\"Fermée, commits hors de main\",\"closed_pr_not_on_main_hint\":\"Fermée, non fusionnée : la supprimer l'efface définitivement.\",\"collapse\":\"Réduire\",\"commits\":\"Commits :\",\"commits_behind_main_2_many\":\"{{count}} commits en retard sur main\",\"commits_behind_main_2_one\":\"{{count}} commit en retard sur main\",\"commits_behind_main_2_other\":\"{{count}} commits en retard sur main\",\"confirm\":\"Confirmer\",\"conflicts_aborted\":\"Conflits — abandonné\",\"create_release_worktree\":\"Worktree de la dernière stable\",\"created_recently\":\"créé récemment\",\"current_step\":\"étape actuelle\",\"cutover_staged_run_cmd_to_finish_or_cancel\":\"Active après `{{cmd}}`, ou annulez dans le menu\",\"cutover_staged_run_the_restart_command_to_finish\":\"Active après `{{cmd}}`\",\"delete_anyway\":\"Supprimer quand même\",\"design_docs\":\"Docs de conception :\",\"dev_fleet\":\"Flotte de dev\",\"discard_untracked_files\":\"Supprime aussi {{count}} fichiers non suivis : {{files}}\",\"discovery_error\":\"Erreur de découverte\",\"disk\":\"Disque :\",\"disk_usage_unavailable\":\"Utilisation du disque indisponible\",\"disk_worktrees\":\"Disque (worktrees)\",\"dismiss\":\"Masquer\",\"dismiss_sync_status\":\"Masquer l'état de la synchronisation\",\"empty_worktree_cannot_be_undone\":\"Vide. Irréversible.\",\"expand\":\"Développer\",\"failed\":\"Échec\",\"failed_to_load_logs\":\"Échec du chargement des journaux\",\"fetches_latest_main_and_replays_refused_if_dirty\":\"Rejoue sur le dernier main. Abandonne en cas de conflit.\",\"filter_worktrees\":\"Filtrer les worktrees…\",\"filter_worktrees_2\":\"Filtrer les worktrees\",\"finished\":\"Terminé\",\"force_remove\":\"Forcer la suppression de {{name}}\",\"force_remove_confirm_desc_many\":\"Supprime le travail non fusionné de {{count}} worktrees. Irréversible.\",\"force_remove_confirm_desc_one\":\"Supprime le travail non fusionné de {{count}} worktree. Irréversible.\",\"force_remove_confirm_desc_other\":\"Supprime le travail non fusionné de {{count}} worktrees. Irréversible.\",\"force_remove_confirm_title\":\"Forcer la suppression des worktrees ?\",\"force_remove_warning\":\"La suppression efface le travail non fusionné.\",\"gateway_did_not_come_back_within_60s_reload_the\":\"Passerelle absente après 60 s. Rechargez la page.\",\"gateway_restarted_mid_sync_run_lost_check_git_st\":\"Passerelle redémarrée pendant la synchro. Relancez Pull+Build.\",\"git_status_failed\":\"échec de git status\",\"has_unmerged_work_removing_deletes_permanently\":\"Travail non fusionné : la suppression l'efface.\",\"hide_legacy_worktrees\":\"Masquer les {{n}} anciens worktrees\",\"hide_logs\":\"Masquer les journaux\",\"issues\":\"Issues :\",\"keep_cutover\":\"Garder la bascule\",\"keeps_name_the_live_target_and_discards_the_stag\":\"« {{name}} » reste active ; le passage à « {{staged}} » est annulé.\",\"keeps_the_live_checkout_the_live_target_and_disc\":\"Annule le passage à {{staged}}\",\"keeps_this_checkout_the_live_target_and_discards\":\"Annule le passage à « {{staged}} »\",\"kept\":\"Conservés\",\"kept_discard_untracked_hint\":\"Cocher une ligne de brouillons supprime ses fichiers.\",\"kept_force_hint\":\"Cocher pour forcer : efface le travail non fusionné.\",\"legacy_worktrees_hidden_show\":\"{{n}} anciens worktrees masqués · Afficher\",\"live\":\"actif\",\"live_checkout_changed_to_name\":\"Active : « {{name}} »\",\"live_state_unknown\":\"État live indisponible\",\"live_state_unknown_help\":\"Checkout actif inconnu. Demandez avant la mise en service.\",\"live_unverified\":\"actif ?\",\"load_pod_logs\":\"Charger les journaux du pod\",\"loading\":\"Chargement…\",\"log\":\"journal ▴\",\"log_2\":\"journal ▾\",\"main\":\"· main\",\"make_live\":\"Mettre en service\",\"make_live_failed\":\"Échec de la mise en service\",\"make_name_live\":\"Rendre « {{name}} » actif ?\",\"make_live_runs_path\":\"Le prochain démarrage lance {{path}}.\",\"marked_live_but_this_install_cant_confirm_it\":\"Installation empaquetée : non confirmé\",\"more_actions\":\"Plus d'actions\",\"no_candidates_found\":\"Aucun candidat trouvé.\",\"no_checkout_found\":\"Aucun checkout {{productName}} trouvé\",\"no_commits_stale\":\"aucun commit, obsolète\",\"no_venv_ui_build_yet_provision_builds_this_workt\":\"Non construit : Provisionner le construit\",\"no_worktrees_found\":\"Aucun worktree trouvé\",\"nothing_selected\":\"Aucune sélection\",\"nothing_to_prune\":\"Rien à élaguer\",\"nothing_under_the_worktrees_root_yet\":\"Aucun worktree\",\"open\":\"Ouvrir\",\"orphan_pods_label\":\"Homes de pods orphelins : {{value}}\",\"parked_on_branch\":\"Resté sur {{branch}}\",\"pending\":\"En attente\",\"pod_cpu\":\"CPU : {{value}}\",\"pod_cpu_usage\":\"Utilisation CPU du pod\",\"pod_home_disk\":\"Disque des homes de pods : {{value}}\",\"pod_home_size\":\"Home du pod : {{value}}\",\"pod_homes_left_on_disk_with_no_live_pod\":\"Dossiers de pod sans pod\",\"pod_memory\":\"Mémoire : {{value}}\",\"pod_memory_of_ceiling\":\"Mémoire utilisée / limite\",\"pod_running_on\":\"Pod : en cours sur :\",\"pod_start_failed\":\"Échec du démarrage du pod\",\"pod_task_chip_many\":\"{{n}} tâches\",\"pod_task_chip_one\":\"{{n}} tâche\",\"pod_task_chip_other\":\"{{n}} tâches\",\"pod_task_count\":\"Tâches du pod\",\"pod_tasks\":\"Tâches : {{value}}\",\"pod_up_name\":\"Pod démarré : {{name}}\",\"pods_are_unavailable_on_this_host\":\"Pods indisponibles ici\",\"pr\":\"PR :\",\"pr_closed_but_branch_has_newer_commits\":\"Fermée, commits plus récents\",\"pr_closed_but_verification_unavailable_retry\":\"PR fermée, non vérifiée : réessayer\",\"pr_closed_not_on_main\":\"PR fermée — absente de main\",\"pr_closed_uncommitted_changes\":\"PR fermée — modifications non validées\",\"pr_merged\":\"PR fusionnée\",\"pr_merged_but_new_commits_pushed_after_merge\":\"Fusionnée, puis nouveaux commits\",\"pr_merged_but_verification_unavailable_retry\":\"PR fusionnée, non vérifiée : réessayer\",\"pr_merged_safe_to_remove_runs_git_worktree_remov\":\"PR fusionnée : suppression sûre. Irréversible.\",\"pr_merged_uncommitted_changes\":\"PR fusionnée, modifications non validées\",\"pr_open_or_unmerged_commits\":\"PR ouverte ou commits non fusionnés\",\"pr_state_closed\":\"fermée\",\"pr_state_merged\":\"fusionnée\",\"pr_state_open\":\"ouverte\",\"protected_worktree\":\"Protégé : main ou actif\",\"provision\":\"Provisionner\",\"provision_failed\":\"Échec du provisionnement\",\"provision_failed_exit_code\":\"Échec du provisionnement (code de sortie {{code}})\",\"provision_failed_status\":\"Échec du provisionnement ({{status}})\",\"provision_failed_to_start\":\"Le provisionnement n’a pas démarré\",\"provision_polling_timed_out_check_pod_logs\":\"Provisionnement expiré. Voir les journaux du pod.\",\"provision_timed_out\":\"Délai de provisionnement dépassé\",\"provisioned\":\"Provisionné\",\"provisioning\":\"Provisionnement\",\"prune_complete\":\"Élagage terminé\",\"prune_failed_count_many\":\"Élagage : {{count}} en échec\",\"prune_failed_count_one\":\"Élagage : {{count}} en échec\",\"prune_failed_count_other\":\"Élagage : {{count}} en échec\",\"prune_failed_to_start\":\"L’élagage n’a pas démarré\",\"prune_merged\":\"Élaguer les fusionnés\",\"prune_preview_failed\":\"Échec de l’aperçu de l’élagage\",\"prune_worktrees\":\"Élaguer les worktrees\",\"pruned_worktrees_many\":\"{{count}} worktrees élagués\",\"pruned_worktrees_one\":\"{{count}} worktree élagué\",\"pruned_worktrees_other\":\"{{count}} worktrees élagués\",\"pruned_worktrees_some_failed_many\":\"{{count}} worktrees élagués ({{failed}} en échec)\",\"pruned_worktrees_some_failed_one\":\"{{count}} worktree élagué ({{failed}} en échec)\",\"pruned_worktrees_some_failed_other\":\"{{count}} worktrees élagués ({{failed}} en échec)\",\"pruning_worktrees\":\"Élagage des worktrees\",\"pull_build_2\":\"Pull+Build\",\"pull_build_failed\":\"Échec de Pull+Build\",\"pull_build_failed_exit_code_detail\":\"Échec de Pull+Build (code de sortie {{code}}) : {{detail}}\",\"pull_build_failed_to_start\":\"Pull+Build n’a pas démarré\",\"pull_build_main\":\"Pull + Build de main\",\"pulls_main_and_rebuilds_6_min_does_not_restart\":\"Récupère main et reconstruit (~6 min). Sans redémarrage.\",\"pulls_main_rebuilds_then_restarts_keep_page_open\":\"Récupère main, reconstruit (~6 min), puis redémarre.\",\"purpose\":\"Objectif :\",\"qa_pod_is_running_but_failing_its_health_check\":\"En marche, contrôle de santé en échec\",\"qa_pod_is_running_click_open_to_use_it\":\"En marche : Ouvrir pour l'utiliser\",\"qa_video\":\"QA + vidéo\",\"rebase\":\"Rebase\",\"rebase_conflicts\":\"Conflits de rebase\",\"rebase_failed\":\"Échec du rebase\",\"rebase_name\":\"Rebaser « {{name}} » ?\",\"rebase_onto_main\":\"Rebase sur la branche de base\",\"rebased_head\":\"Rebasé (HEAD {{head}})\",\"refresh\":\"Actualiser\",\"refresh_fleet\":\"Actualiser la flotte\",\"remove\":\"Supprimer\",\"remove_closed_pr\":\"Supprimer (PR fermée)\",\"remove_name\":\"Supprimer « {{name}} » ?\",\"remove_selected\":\"Supprimer la sélection\",\"removed\":\"Supprimé\",\"removed_name\":\"{{name}} supprimé\",\"removes_worktrees_and_stops_pods_cannot_be_undon\":\"Supprime les worktrees et arrête les pods. Action irréversible.\",\"removing\":\"Retrait en cours\",\"repoint_the_live_gateway_at_this_worktree_restar\":\"Lancer la passerelle active d'ici (redémarre)\",\"repoint_the_live_gateway_back_at_main_restarts_t\":\"Lancer la passerelle active depuis main (redémarre)\",\"restart\":\"Redémarrer\",\"restart_failed\":\"Échec du redémarrage\",\"restart_waits_for_removal\":\"Une suppression est en cours. Réessayez ensuite.\",\"restart_gateway\":\"Redémarrer la passerelle\",\"restart_gateway_2\":\"Redémarrer la passerelle ?\",\"restart_gateway_to_apply_the_new_build\":\"redémarrer pour appliquer\",\"restart_pending\":\"Redémarrage en attente\",\"restart_pod\":\"Redémarrer le pod\",\"restarted_name\":\"{{name}} redémarré\",\"restarting_completes_the_pending_cutover_boots\":\"Redémarre sur « {{staged}} », pas le checkout actuel.\",\"restarting_reconnecting\":\"Redémarrage — reconnexion…\",\"rows_count_many\":\"{{n}} lignes\",\"rows_count_one\":\"{{n}} ligne\",\"rows_count_other\":\"{{n}} lignes\",\"rows_filtered_count_many\":\"{{shown}} / {{n}} lignes\",\"rows_filtered_count_one\":\"{{shown}} / {{n}} ligne\",\"rows_filtered_count_other\":\"{{shown}} / {{n}} lignes\",\"scanning_merged\":\"Recherche des fusionnés…\",\"select\":\"Sélectionner {{name}}\",\"sort_behind\":\"Tri : retard\",\"sort_name\":\"Tri : nom\",\"sort_recent\":\"Tri : récent\",\"sort_status\":\"Tri : statut\",\"sort_worktrees\":\"Trier les worktrees\",\"stages_name_as_the_live_target_to_finish_the_undo\":\"Utilise « {{name}} » après `{{cmd}}`.\",\"stages_the_code_behind_the_live_dashboard_manual\":\"Active après `{{cmd}}`. Exige un worktree construit.\",\"start\":\"Démarrer\",\"starting\":\"démarrage…\",\"starting_pod_for_name_can_take_1_min\":\"Démarrage de {{name}}… (~1 min)\",\"stop_pod\":\"Arrêter le pod\",\"stopped_name\":\"{{name}} arrêté\",\"stopping_pod\":\"Arrêt du pod\",\"swaps_the_code_behind_the_live_dashboard_to_this\":\"Redémarre la passerelle sur ce worktree. Exige un build.\",\"switches_the_live_dashboard_back_to_name_and_restarts\":\"Redémarre la passerelle sur « {{name}} ».\",\"sync_progress\":\"Progression de la synchronisation\",\"synced\":\"Synchronisé\",\"synced_restart_gateway_to_apply_the_new_build\":\"Synchronisé. Redémarrez pour appliquer.\",\"syncing\":\"Synchronisation\",\"the_live_gateway_on_this_port_runs_from_this_che\":\"La passerelle active tourne d'ici\",\"the_primary_checkout_is_on_branch_not_base\":\"Sur {{branch}}, pas {{base}} : Pull+Build refusé\",\"the_primary_checkout_this_fleet_is_discovered_fr\":\"Checkout principal\",\"tickets\":\"Tickets :\",\"toggle_log\":\"Afficher/masquer le journal\",\"toggle_provision_log\":\"Afficher/masquer le journal de provisionnement\",\"token_mint_failed\":\"Échec de la génération du jeton\",\"total_disk_used_by_running_pod_homes\":\"Disque des dossiers de pod\",\"uncommitted_changes\":\"modifications non commitées\",\"undo_make_live_failed\":\"Impossible de rétablir la version précédente du tableau de bord\",\"restore_installed_build\":\"Restaurer la version installée\",\"live_target_pinned_notice\":\"Le tableau de bord exécute un worktree, pas la version installée.\",\"restore_installed_build_confirm_restart\":\"Redémarre sur la version installée. Tes worktrees sont conservés.\",\"restore_installed_build_confirm_clear\":\"« Mettre en service » était prêt mais n’a jamais servi : rien ne redémarre.\",\"restore_installed_build_confirm_manual\":\"Pour finir, lance {{cmd}} dans un terminal hors de tout worktree.\",\"restore_installed_build_failed\":\"Impossible de restaurer la version installée\",\"restore_installed_build_stop_worktree\":\"Ne plus utiliser le worktree\",\"restore_installed_restart_pending\":\"Le worktree tourne encore. Pour finir, lance {{cmd}} hors de tout worktree.\",\"undo_to_name\":\"Revenir à {{name}}\",\"up_to_date_with_main\":\"à jour avec main\",\"verifying\":\"Vérification\",\"waiting_for_the_new_gateway_process_the_page_rel\":\"La page se recharge à son retour.\",\"worktrees_created_under_a_previous_repository_na\":\"Créé sous un ancien nom de dépôt\",\"add_host\":\"Ajouter un hôte\",\"add_host_failed\":\"Impossible d’ajouter l’hôte\",\"api_key\":\"Clé d’API\",\"api_key_removed\":\"Clé d'API supprimée\",\"api_key_saved\":\"Une clé est enregistrée.\",\"aws_profile\":\"Profil AWS\",\"branches\":\"Branches\",\"host_kind\":\"Type d’hôte\",\"host_online\":\"En ligne\",\"host_starting\":\"Démarrage\",\"hosts\":\"Hôtes\",\"hosts_unavailable\":\"Impossible de lire les hôtes\",\"no_aws_profiles\":\"Aucun profil AWS enregistré\",\"no_branch_matches\":\"Aucun résultat\",\"no_output_yet\":\"(pas encore de sortie)\",\"no_pod_running\":\"Aucun pod en cours.\",\"pod_sign_in\":\"Connexion des pods\",\"pods_on_host\":\"Pods sur {{host}}\",\"pods_on_this_computer\":\"Pods sur cet ordinateur\",\"pr_state_draft\":\"brouillon\",\"region\":\"Région\",\"remove_host_desc\":\"Supprime la machine et tout son contenu. Irréversible.\",\"remove_host_failed\":\"Impossible de supprimer l’hôte\",\"remove_host_name\":\"Supprimer l’hôte {{name}}\",\"remove_key\":\"Supprimer la clé\",\"replace_key\":\"Remplacer la clé\",\"save\":\"Enregistrer\",\"set_up\":\"Configurer\",\"sign_in_api_key\":\"Clé d’API Kiro\",\"sign_in_failed\":\"Impossible d’enregistrer la connexion des pods\",\"sign_in_help\":\"Kiro Crew garde la clé ; elle n'est plus jamais affichée.\",\"sign_in_host\":\"Connexion de cet ordinateur\",\"sign_in_saved\":\"Connexion des pods enregistrée\",\"sign_in_unavailable\":\"Impossible de lire la connexion des pods\",\"size\":\"Taille\",\"stage_merged\":\"Fusionnée\",\"stage_not_built\":\"Non compilée\",\"stage_ready\":\"Prête\",\"stage_ready_hint\":\"Construit : démarrer un pod\",\"stage_running\":\"En cours\",\"stage_unhealthy\":\"En échec\",\"start_pod\":\"Démarrer un pod\",\"this_computer\":\"Cet ordinateur\",\"host_pods_one\":\"{{n}} pod\",\"host_pods_many\":\"{{n}} de pods\",\"host_pods_other\":\"{{n}} pods\",\"sync_timed_out\":\"Expiré après 30 min\",\"prune_not_processed\":\"Non traité\",\"logs_empty\":\"(vide)\",\"notes\":\"Remarques\",\"pr_number_state\":\"#{{number}} {{state}}\",\"notes_count_one\":\"{{n}} remarque\",\"notes_count_many\":\"{{n}} de remarques\",\"notes_count_other\":\"{{n}} remarques\",\"host_cancelled\":\"Annulé\",\"host_failed\":\"Échec\",\"host_label\":\"Nom (facultatif)\",\"host_launch_started\":\"Lancement démarré (~10 min)\",\"host_limit_reached\":\"Limite d'hôtes atteinte. Retirez-en un.\",\"host_needs_sign_in\":\"En attente de votre connexion\",\"host_removed_when\":\"supprimé {{when}}\",\"host_removing\":\"Suppression de {{name}}\",\"host_stopped\":\"Arrêté\",\"hosts_need_newer\":\"Les hôtes exigent un Kiro Crew plus récent\",\"hosts_not_approved\":\"Approuvez le nouvel accès de Dev Fleet dans Apps.\",\"lifetime_hours\":\"Durée de vie (heures)\",\"profile_registered\":\"Profil {{name}} enregistré\",\"profiles_cannot_list\":\"Exige AWS CLI v2 pour lister les profils\",\"profiles_unavailable\":\"Impossible de lire les profils AWS\",\"region_placeholder\":\"La région du profil\",\"register_profile_failed\":\"Impossible d'enregistrer le profil\",\"remove_host\":\"Supprimer la machine\",\"sign_in_needs_newer\":\"Exige un Kiro Crew plus récent\",\"sign_in_not_approved\":\"Approuvez le nouvel accès de Dev Fleet dans Apps.\",\"step_connect\":\"Connexion\",\"step_preflight\":\"Vérification\",\"step_provision\":\"Provisionnement\",\"step_signin\":\"Connexion à Kiro\",\"host_up_unsigned\":\"En marche, non connecté\",\"host_sign_in_with_key\":\"Connexion avec clé d'API\",\"pod_open_forward\":\"{{name}} ouvert sur {{host}} (lien 2 h)\",\"pod_starting_on_host\":\"Démarrage de {{name}} sur {{host}} ({{commit}})\",\"pod_dirty_not_shipped\":\"Modifications non validées de {{name}} non envoyées\",\"remote_phase\":\"Sur {{host}} : {{phase}}\",\"remote_failed\":\"Le pod n'a pas démarré.\",\"host_removing_state\":\"En suppression\",\"host_removal_failed\":\"Échec de la suppression\",\"host_removal_retry\":\"essais : {{n}}\",\"host_pods_of_max\":\"{{n}} pods sur {{max}}\",\"host_pod_limit\":\"Hôte plein ({{n}} sur {{max}} pods)\",\"remote_link_open\":\"Lien ouvert, se ferme {{when}}\",\"close_link\":\"Fermer le lien\",\"link_closed\":\"Lien vers {{name}} fermé\",\"host_not_ready_note\":\"{{host}} n'est pas encore en ligne.\",\"pods_limits_not_enforced\":\"Pas de limites de pod\",\"pods_unreadable\":\"Pods illisibles : {{reason}}\",\"host_pods_unknown\":\"pods inconnus\",\"machine_name\":\"Nom de la machine\",\"machine_name_after\":\"Nom de la machine, après {{prefix}}\",\"machine_name_rule\":\"Après {{prefix}}, jusqu'à {{max}} caractères\",\"machine_name_none_fits\":\"Aucun nom ne convient à cette voie\",\"host_failed_note\":\"{{host}} a échoué. Retirez-le dans la barre.\",\"pod_process_died\":\"Processus arrêté\",\"pod_process_died_hint\":\"Planté ou tué. Démarrer le pod le relance.\",\"host_code_help\":\"Saisissez ce code sur la page de connexion.\",\"host_code_open\":\"Ouvrir la page de connexion\",\"host_code_new\":\"Afficher un nouveau code\",\"host_code_signed_in\":\"Déjà connecté.\",\"host_code_not_waiting\":\"Aucune connexion en attente.\",\"host_code_unreadable\":\"Aucun code reçu.\",\"host_code_settings\":\"Réglages Remote Crew\",\"host_sign_in_legend\":\"Se connecter à Kiro\",\"host_sign_in_with_code\":\"Connexion avec un code\",\"host_sign_in_skip\":\"Laisser déconnecté\",\"no_aws_profiles_anywhere\":\"Aucun profil AWS. Lancez d'abord aws configure.\",\"pod_state_unknown\":\"État inconnu\",\"pod_state_unknown_hint\":\"Pods illisibles\",\"sign_in_in_effect\":\"en vigueur\",\"sign_in_key_works\":\"Fonctionne\",\"sign_in_key_missing\":\"Pas de clé\",\"sign_in_host_works\":\"Fonctionne\",\"sign_in_host_needs\":\"Exige connexion et aperçu\",\"new_pod_from_source\":\"Nouveau pod depuis une source\",\"source_help\":\"Démarre sur {{host}}.\",\"source_search\":\"Branche, #PR ou commit\",\"source_choose\":\"Source\",\"source_use_typed\":\"Utiliser {{text}}\",\"source_group_channels\":\"Canaux\",\"source_group_insider\":\"Versions Insider\",\"source_group_stable\":\"Versions stables\",\"source_group_lts\":\"Versions LTS\",\"source_group_configured\":\"Canaux configurés\",\"source_group_prs\":\"Pull requests ouvertes\",\"source_group_branches\":\"Branches\",\"source_main_sub\":\"commit le plus récent, {{commit}}\",\"source_nightly_sub\":\"main à {{commit}}, construit {{built}}\",\"source_newest\":\"plus récente : {{version}}\",\"source_channel_pinned\":\"{{label}} : commit épinglé\",\"source_channel_empty\":\"aucune version listée\",\"source_channel_skipped\":\"Canal ignoré : {{reason}}\",\"source_owner_only_remote\":\"Propriétaire seul (distant {{remote}})\",\"source_pr_by\":\"par {{author}}\",\"source_fork\":\"Fork\",\"source_fork_confirm\":\"Le fork #{{number}} de {{author}} ({{commit}}) tourne en votre nom. Démarrer.\",\"source_fork_no_head\":\"Commit de tête de #{{number}} illisible : démarrage impossible.\",\"source_more_rows\":\"{{n}} de plus : tapez pour filtrer\",\"source_older\":\"Anciennes : tapez une version, ex. stable:0.9.0\",\"source_no_gh\":\"Connectez gh pour lister les PR\",\"source_reset_needed\":\"Un pod Windows ne peut pas redémarrer. La mise à jour efface ses données.\",\"source_reset_go\":\"Effacer ses données et redémarrer\",\"source_list_failed\":\"Sources non listées\",\"source_stop_after\":\"S'arrêter après\",\"source_stop_worktree\":\"Worktree uniquement\",\"source_stop_build\":\"Compiler sans démarrer\",\"source_stop_start\":\"Compiler et démarrer\",\"source_remote_builds\":\"{{host}} le construit\",\"source_existing\":\"Met à jour {{name}}, avance rapide seule\",\"source_build_note\":\"Pas la version publiée\",\"source_start\":\"Compiler et démarrer\",\"source_build\":\"Compiler\",\"source_make_worktree\":\"Créer le worktree\",\"source_update_rebuild\":\"Mettre à jour et recompiler\",\"source_start_failed\":\"Démarrage impossible\",\"source_steps\":\"Étapes\",\"source_job_head\":\"{{source}} sur {{host}}\",\"source_step_resolve\":\"Trouver le commit\",\"source_step_fetch\":\"Le récupérer\",\"source_step_worktree\":\"Worktree\",\"source_step_build\":\"Compiler\",\"source_step_start\":\"Démarrer le pod\",\"source_state_pending\":\"en attente\",\"source_state_active\":\"en cours\",\"source_state_done\":\"terminé\",\"source_state_skipped\":\"ignoré\",\"source_state_failed\":\"échec\",\"source_done_up\":\"Le pod {{name}} est démarré.\",\"source_done_stopped\":\"{{name}} prêt, non démarré\",\"source_ended_ok\":\"{{name}} est prêt\",\"source_moved\":\"{{name}} a bougé : {{at}} → {{now}}\",\"source_pull_rebuild\":\"Récupérer et recompiler\",\"sign_in_host_login\":\"La connexion Kiro Crew de cet ordinateur\",\"sign_in_reason_locked\":\"Verrouillé par ce build\",\"sign_in_reason_not_signed_in\":\"Connectez cet ordinateur\",\"sign_in_reason_no_lend\":\"Approuver dans Apps\",\"sign_in_reason_not_allowed\":\"Enregistrer pour activer\",\"sign_in_reason_unknown\":\"Ne fonctionne pas\",\"host_code_lapsed\":\"Code expiré\",\"host_code_left\":\"encore {{n}} s\",\"host_code_ran_out\":\"Code expiré\",\"host_pod_key_sent\":\"clé de pod envoyée\",\"host_pods_signed_in_too\":\"Ses pods aussi connectés\",\"host_pods_not_signed_in\":\"Ses pods non connectés\",\"pod_problem_locked\":\"Déconnecté : verrouillé par ce build\",\"pod_problem_not_allowed\":\"Déconnecté : choisir une connexion de pod\",\"pod_problem_no_lend_grant\":\"Déconnecté : approuver dans Apps\",\"pod_problem_no_host_gateway\":\"Déconnecté : relancer quand Kiro Crew tourne\",\"pod_problem_host_not_signed_in\":\"Déconnecté : connectez cet ordinateur\",\"sign_in_not_set_up\":\"Non configuré\",\"sign_in_old_host_on\":\"Non configuré : seulement avec l'aperçu actif.\",\"sign_in_old_host_off\":\"Non configuré : les nouveaux pods démarrent déconnectés.\",\"sign_in_open_apps\":\"Ouvrir Dev Fleet dans Apps\",\"sign_in_recheck\":\"Vérifier à nouveau\",\"host_elapsed_min\":\"{{n}} min\",\"host_state_step\":\"{{state}} : {{step}}, {{elapsed}}\",\"host_state_step_only\":\"{{state}} : {{step}}\",\"reason_details\":\"Détails\",\"remote_row_clean\":\"rien n'est resté en arrière\",\"remote_row_commit\":\"envoyé {{commit}}\",\"remote_row_dirty\":\"non validé, non envoyé\",\"remote_row_phase\":\"phase : {{phase}}\",\"remote_stuck_job\":\"{{phase}} depuis {{n}} min ; tâche de l'hôte arrêtée.\",\"remote_stuck_phase\":\"{{phase}} depuis {{n}} min, sans changement.\",\"remote_stuck_title\":\"Pod peut-être bloqué\",\"pods_limits_tip\":\"Pas de systemd ici : limites de mémoire, CPU et tâches désactivées, un pod planté reste arrêté.\",\"source_build_tip\":\"Indique la version suivante et un build depuis les sources, avec le moteur de cet ordinateur.\",\"host_removing_for\":\"Suppression, {{n}} s\",\"remote_job_gone\":\"Tâche de l'hôte terminée.\",\"remote_phase_timed_out\":\"Étape trop longue.\",\"remote_job_stopped\":\"Tâche de l'hôte arrêtée.\",\"already_running\":\"Déjà en cours\",\"already_stopped\":\"Déjà arrêté\",\"recorded_for_next_boot\":\"Laissé en cours ; s'applique au prochain démarrage\",\"already_gone\":\"Déjà supprimé\",\"provision_elsewhere\":\"Compilé ailleurs\",\"live_changed_elsewhere\":\"Modifié ailleurs\",\"add_host_billed\":\"Machine facturée sur votre compte\",\"host_count_of_max\":\"{{live}} sur {{max}}\",\"removed_after_h\":\"supprimée après {{hours}} h\",\"hours_short\":\"{{n}} h\",\"host_options\":\"Options\",\"profile_new\":\"nouveau\",\"pod_reading\":\"Lecture\",\"pod_sign_in_host\":\"Connexion de l'hôte\",\"pod_sign_in_api_key\":\"Clé d'API\",\"pod_sign_in_host_login\":\"Cet ordinateur\",\"pod_sign_in_none\":\"Déconnecté\",\"host_nothing_created\":\"Rien créé\",\"host_forget\":\"Oublier\",\"host_forget_at\":\"Oublier {{when}}\",\"host_may_remain\":\"Ceci peut encore coûter de l'argent.\",\"host_not_forgotten\":\"Non oublié\",\"host_removal_next\":\"suivant {{when}}\",\"checkout_set_label\":\"Choisir le checkout\",\"host_removing_note\":\"{{host}} est en cours de suppression.\",\"host_removal_failed_note\":\"La suppression de {{host}} a échoué. Kiro Crew réessaie.\",\"pod_host_removing\":\"Hôte en suppression\",\"remote_sent\":\"Envoyé {{size}}, {{s}} s\",\"remote_sent_thin\":\"pack mince\",\"remote_sent_whole\":\"pack entier\",\"remote_sent_nothing\":\"Déjà sur l'hôte\",\"remote_sent_public\":\"Depuis main public\",\"remote_pack_whole\":\"Envoyé entier : objets absents ici.\",\"change\":\"Changer\",\"checkout_path\":\"Chemin\",\"checkout_env_override\":\"KIROCREW_DEVFLEET_REPO a priorité.\",\"checkout_own_risk\":\"Fait tourner Kiro Crew : Pull+Build le reconstruit.\",\"fetch_bases_offer\":\"Récupérer, envoyer moins la prochaine fois\",\"fetch_bases_what\":\"{{n}} versions, ~{{mib}} MiB\",\"fetch_bases_on\":\"Récupérer d'abord : oui\",\"turn_off\":\"Désactiver\",\"nothing_sent\":\"Rien envoyé\",\"sent_size\":\"{{size}} envoyés\",\"rebuilding\":\"Reconstruction\",\"new_machine\":\"Nouvelle machine\",\"existing_machine\":\"Machine existante\",\"ssh_destination\":\"Destination SSH\",\"ssh_destination_placeholder\":\"alias ou user@host\",\"ssh_port\":\"Port\",\"can_run_pods\":\"Peut lancer des pods\",\"cannot_run_pods\":\"Ne peut pas lancer de pods\",\"run_in_terminal\":\"À lancer dans votre terminal\",\"copy\":\"Copier\",\"key_not_checked_details\":\"Votre configuration ssh ne vérifie pas la clé de cet hôte.\",\"not_ready\":\"Pas prêt\",\"detach_host_name\":\"Détacher {{name}}\",\"detach_keeps\":\"Détacher garde la machine et ses fichiers.\",\"also_delete_pods_folder\":\"Supprimer aussi le dossier des pods\",\"detach\":\"Détacher\",\"host_detached\":\"{{name}} détaché\",\"host_other_app\":\"Associé à une autre app\",\"attach_user_tip\":\"En attente de l'utilisateur SSH\",\"pod_sign_in_differs_tip\":\"Les pods sont réglés sur {{mode}}\",\"key_remove_pending\":\"Retrait de clé en attente\",\"key_acknowledge\":\"Lui laisser recevoir la clé\",\"owner_must_read\":\"Le propriétaire de la machine doit le confirmer :\",\"provider\":\"Fournisseur\",\"billed_for\":\"Facturé : {{what}}\",\"size_vcpu\":\"{{n}} vCPU\",\"size_gb\":\"{{n}} Go\",\"inferred_not_fetched\":\"Rien n'est récupéré ni modifié tant que vous ne le choisissez pas.\",\"not_fetched\":\"non récupéré\",\"host_attached\":\"Machine rattachée\",\"host_attached_no_pods\":\"Machine rattachée, mais elle ne peut pas encore lancer de pods\",\"detach_stops_pods_one\":\"Son pod y est arrêté.\",\"detach_stops_pods_other\":\"Ses {{count}} pods y sont arrêtés.\",\"host_failed_still_bills\":\"La machine tourne encore et coûte jusqu'au retrait\",\"host_not_listed\":\"Cet hôte n'est pas dans la liste pour le moment.\",\"detach_stops_pods_many\":\"Ses {{count}} pods y sont arrêtés.\"},\"coreNotices\":{\"attach_notice\":\"Un pod y tourne en tant que {{user}} et peut lire et modifier les fichiers de cet utilisateur.\",\"attach_key_notice\":\"Un pod y tourne en tant que {{user}}, peut lire et modifier les fichiers de cet utilisateur et reçoit la clé API Kiro des pods.\"}}")
	},
	hi: {
		api: { "client": {
			"proxy_challenge_reload": "एक्सेस प्रॉक्सी ने अनुरोध ठुकराया। टैब फिर लोड करें।",
			"server_temporarily_unavailable_http_status": "सर्वर उपलब्ध नहीं (HTTP {{status}})"
		} },
		apps: {
			"backend": {
				"restart_exhausted_message_one": "रीस्टार्ट {{count}} बार विफल। {{app}} बंद करके चालू करें।",
				"restart_exhausted_message_other": "रीस्टार्ट {{count}} बार विफल। {{app}} बंद करके चालू करें।",
				"restart_exhausted_title": "{{app}} पुनः आरंभ नहीं हो पा रहा है"
			},
			"devFleet": { "manifest": {
				"display_name": "Dev Fleet",
				"page_label": "Dev Fleet"
			} }
		},
		pages: /* @__PURE__ */ JSON.parse("{\"devFleetPage\":{\"applies_the_last_pull_build_the_dashboard_will_b\":\"पिछला Pull+Build लागू करता है। पेज फिर जुड़ता है।\",\"backend_unavailable\":\"बैकएंड उपलब्ध नहीं है\",\"branch\":\"ब्रांच:\",\"build_finished_restarting_gateway\":\"बिल्ड हुआ। रीस्टार्ट…\",\"build_pending\":\"बिल्ड बाकी है\",\"build_pending_restart_gateway_to_apply_kirocrew\":\"लागू करने को गेटवे रीस्टार्ट करें\",\"building\":\"बिल्ड हो रहा है…\",\"built_but_pods_cannot_run_on_this_host_preview_i\":\"बिल्ड हुआ; यहाँ पॉड नहीं चलते\",\"cancel\":\"रद्द करें\",\"cancel_staged_cutover\":\"स्टेज किया गया कटओवर रद्द करें\",\"cancel_staged_cutover_2\":\"स्टेज किया गया कटओवर रद्द करें?\",\"cannot_remove_the_main_worktree\":\"मुख्य वर्कट्री हटाई नहीं जा सकती\",\"cannot_resolve_worktree_path_for_name\":\"{{name}} का पथ नहीं\",\"close\":\"बंद करें\",\"closed_has_unmerged_commits\":\"बंद, कमिट main में नहीं\",\"closed_pr_not_on_main_hint\":\"बंद, मर्ज नहीं: हटाने से हमेशा के लिए मिटेगा।\",\"collapse\":\"समेटें\",\"commits\":\"कमिट:\",\"commits_behind_main_2_one\":\"main से {{count}} कमिट पीछे\",\"commits_behind_main_2_other\":\"main से {{count}} कमिट पीछे\",\"confirm\":\"पुष्टि करें\",\"conflicts_aborted\":\"कॉन्फ़्लिक्ट — रद्द किया गया\",\"create_release_worktree\":\"नवीनतम स्टेबल वर्कट्री\",\"created_recently\":\"हाल ही में बनी\",\"current_step\":\"मौजूदा चरण\",\"cutover_staged_run_cmd_to_finish_or_cancel\":\"`{{cmd}}` के बाद लाइव, या मेनू में रद्द करें\",\"cutover_staged_run_the_restart_command_to_finish\":\"`{{cmd}}` के बाद लाइव\",\"delete_anyway\":\"फिर भी हटाएँ\",\"design_docs\":\"डिज़ाइन दस्तावेज़:\",\"dev_fleet\":\"डेव फ़्लीट\",\"discard_untracked_files\":\"{{count}} अनट्रैक्ड फ़ाइलें भी मिटेंगी: {{files}}\",\"discovery_error\":\"डिस्कवरी त्रुटि\",\"disk\":\"डिस्क:\",\"disk_usage_unavailable\":\"डिस्क उपयोग उपलब्ध नहीं\",\"disk_worktrees\":\"डिस्क (वर्कट्री)\",\"dismiss\":\"खारिज करें\",\"dismiss_sync_status\":\"सिंक स्थिति खारिज करें\",\"empty_worktree_cannot_be_undone\":\"खाली। पूर्ववत नहीं।\",\"expand\":\"विस्तृत करें\",\"failed\":\"विफल\",\"failed_to_load_logs\":\"लॉग लोड नहीं हो सके\",\"fetches_latest_main_and_replays_refused_if_dirty\":\"नवीनतम main पर दोहराता है। टकराव पर रुकता है।\",\"filter_worktrees\":\"वर्कट्री फ़िल्टर करें…\",\"filter_worktrees_2\":\"वर्कट्री फ़िल्टर करें\",\"finished\":\"समाप्त\",\"force_remove\":\"{{name}} बलपूर्वक हटाएं\",\"force_remove_confirm_desc_one\":\"{{count}} वर्कट्री का बिना मर्ज काम मिटेगा। पूर्ववत नहीं।\",\"force_remove_confirm_desc_other\":\"{{count}} वर्कट्री का बिना मर्ज काम मिटेगा। पूर्ववत नहीं।\",\"force_remove_confirm_title\":\"worktree ज़बरन हटाएँ?\",\"force_remove_warning\":\"हटाने से बिना मर्ज काम हमेशा के लिए मिटेगा।\",\"gateway_did_not_come_back_within_60s_reload_the\":\"60 s में गेटवे नहीं लौटा। पेज फिर लोड करें।\",\"gateway_restarted_mid_sync_run_lost_check_git_st\":\"सिंक के बीच गेटवे रीस्टार्ट हुआ। Pull+Build फिर चलाएँ।\",\"git_status_failed\":\"git status विफल\",\"has_unmerged_work_removing_deletes_permanently\":\"बिना मर्ज काम है: हटाने से मिटेगा।\",\"hide_legacy_worktrees\":\"{{n}} पुरानी वर्कट्री छिपाओ\",\"hide_logs\":\"लॉग छिपाएँ\",\"issues\":\"इश्यू:\",\"keep_cutover\":\"कटओवर रखें\",\"keeps_name_the_live_target_and_discards_the_stag\":\"“{{name}}” लाइव रहेगा; “{{staged}}” पर बदलाव रद्द।\",\"keeps_the_live_checkout_the_live_target_and_disc\":\"{{staged}} पर बदलाव रद्द करता है\",\"keeps_this_checkout_the_live_target_and_discards\":\"“{{staged}}” पर बदलाव रद्द करता है\",\"kept\":\"रखा गया\",\"kept_discard_untracked_hint\":\"स्क्रैच वाली पंक्ति चुनने से उसकी फ़ाइलें मिटेंगी।\",\"kept_force_hint\":\"ज़बरदस्ती के लिए चुनें: बिना मर्ज काम मिटेगा।\",\"legacy_worktrees_hidden_show\":\"{{n}} पुरानी वर्कट्री छिपी हैं · दिखाओ\",\"live\":\"लाइव\",\"live_checkout_changed_to_name\":\"अब लाइव: “{{name}}”\",\"live_state_unknown\":\"लाइव स्थिति उपलब्ध नहीं\",\"live_state_unknown_help\":\"लाइव चेकआउट अज्ञात। लाइव करने से पहले पूछें।\",\"live_unverified\":\"लाइव?\",\"load_pod_logs\":\"पॉड लॉग लोड करें\",\"loading\":\"लोड हो रहा है…\",\"log\":\"लॉग ▴\",\"log_2\":\"लॉग ▾\",\"main\":\"· main\",\"make_live\":\"लाइव करें\",\"make_live_failed\":\"लाइव करना विफल\",\"make_name_live\":\"“{{name}}” को लाइव करें?\",\"make_live_runs_path\":\"अगली शुरुआत {{path}} चलाएगी।\",\"marked_live_but_this_install_cant_confirm_it\":\"पैकेज इंस्टॉल: पुष्टि नहीं\",\"more_actions\":\"और कार्रवाइयां\",\"no_candidates_found\":\"कोई उम्मीदवार नहीं मिला।\",\"no_checkout_found\":\"कोई {{productName}} चेकआउट नहीं मिला\",\"no_commits_stale\":\"कोई कमिट नहीं, पुरानी\",\"no_venv_ui_build_yet_provision_builds_this_workt\":\"बिल्ड नहीं: प्रोविज़न बिल्ड करेगा\",\"no_worktrees_found\":\"कोई वर्कट्री नहीं मिली\",\"nothing_selected\":\"कुछ चुना नहीं गया\",\"nothing_to_prune\":\"प्रून करने के लिए कुछ नहीं\",\"nothing_under_the_worktrees_root_yet\":\"अभी कोई वर्कट्री नहीं\",\"open\":\"खोलें\",\"orphan_pods_label\":\"अनाथ पॉड होम: {{value}}\",\"parked_on_branch\":\"{{branch}} पर रुका हुआ\",\"pending\":\"लंबित\",\"pod_cpu\":\"CPU: {{value}}\",\"pod_cpu_usage\":\"पॉड CPU उपयोग\",\"pod_home_disk\":\"पॉड-होम डिस्क: {{value}}\",\"pod_home_size\":\"पॉड होम: {{value}}\",\"pod_homes_left_on_disk_with_no_live_pod\":\"बिना पॉड के पॉड होम\",\"pod_memory\":\"मेमोरी: {{value}}\",\"pod_memory_of_ceiling\":\"मेमोरी उपयोग / सीमा\",\"pod_running_on\":\"पॉड: चल रहा है :\",\"pod_start_failed\":\"पॉड शुरू करना विफल\",\"pod_task_chip_one\":\"{{n}} कार्य\",\"pod_task_chip_other\":\"{{n}} कार्य\",\"pod_task_count\":\"पॉड टास्क\",\"pod_tasks\":\"कार्य: {{value}}\",\"pod_up_name\":\"पॉड चालू: {{name}}\",\"pods_are_unavailable_on_this_host\":\"यहाँ पॉड उपलब्ध नहीं\",\"pr\":\"PR:\",\"pr_closed_but_branch_has_newer_commits\":\"बंद, नए कमिट\",\"pr_closed_but_verification_unavailable_retry\":\"PR बंद, असत्यापित: फिर कोशिश करें\",\"pr_closed_not_on_main\":\"PR बंद — main पर नहीं\",\"pr_closed_uncommitted_changes\":\"PR बंद — बिना कमिट किए बदलाव\",\"pr_merged\":\"PR मर्ज हो गया\",\"pr_merged_but_new_commits_pushed_after_merge\":\"मर्ज, फिर नए कमिट\",\"pr_merged_but_verification_unavailable_retry\":\"PR मर्ज, असत्यापित: फिर कोशिश करें\",\"pr_merged_safe_to_remove_runs_git_worktree_remov\":\"PR मर्ज: हटाना सुरक्षित। पूर्ववत नहीं।\",\"pr_merged_uncommitted_changes\":\"PR मर्ज हुआ, बिना कमिट बदलाव हैं\",\"pr_open_or_unmerged_commits\":\"PR खुला है या कमिट अनमर्ज्ड हैं\",\"pr_state_closed\":\"बंद\",\"pr_state_merged\":\"मर्ज हुआ\",\"pr_state_open\":\"खुला\",\"protected_worktree\":\"सुरक्षित: main या लाइव\",\"provision\":\"प्रोविज़न करें\",\"provision_failed\":\"प्रोविज़न विफल\",\"provision_failed_exit_code\":\"प्रोविज़न विफल (exit {{code}})\",\"provision_failed_status\":\"प्रोविज़न विफल ({{status}})\",\"provision_failed_to_start\":\"प्रोविज़न शुरू नहीं हो सका\",\"provision_polling_timed_out_check_pod_logs\":\"प्रोविज़न का समय खत्म। पॉड लॉग देखें।\",\"provision_timed_out\":\"प्रोविज़न का समय समाप्त\",\"provisioned\":\"प्रोविज़न हो गया\",\"provisioning\":\"प्रोविज़न हो रहा है\",\"prune_complete\":\"प्रून पूरा हुआ\",\"prune_failed_count_one\":\"प्रून: {{count}} विफल\",\"prune_failed_count_other\":\"प्रून: {{count}} विफल\",\"prune_failed_to_start\":\"प्रून शुरू नहीं हो सका\",\"prune_merged\":\"मर्ज्ड प्रून करें\",\"prune_preview_failed\":\"प्रून पूर्वावलोकन विफल\",\"prune_worktrees\":\"वर्कट्री प्रून करें\",\"pruned_worktrees_one\":\"{{count}} वर्कट्री प्रून किया गया\",\"pruned_worktrees_other\":\"{{count}} वर्कट्री प्रून किए गए\",\"pruned_worktrees_some_failed_one\":\"{{count}} वर्कट्री प्रून किया गया ({{failed}} विफल)\",\"pruned_worktrees_some_failed_other\":\"{{count}} वर्कट्री प्रून किए गए ({{failed}} विफल)\",\"pruning_worktrees\":\"वर्कट्री प्रून हो रही हैं\",\"pull_build_2\":\"पुल+बिल्ड\",\"pull_build_failed\":\"पुल+बिल्ड विफल\",\"pull_build_failed_exit_code_detail\":\"Pull+Build विफल (exit {{code}}): {{detail}}\",\"pull_build_failed_to_start\":\"पुल+बिल्ड शुरू नहीं हो सका\",\"pull_build_main\":\"main पुल + बिल्ड करें\",\"pulls_main_and_rebuilds_6_min_does_not_restart\":\"main खींचकर बिल्ड करता है (~6 मिनट)। रीस्टार्ट नहीं।\",\"pulls_main_rebuilds_then_restarts_keep_page_open\":\"main खींचकर बिल्ड (~6 मिनट), फिर रीस्टार्ट।\",\"purpose\":\"उद्देश्य:\",\"qa_pod_is_running_but_failing_its_health_check\":\"चल रहा, हेल्थ चेक विफल\",\"qa_pod_is_running_click_open_to_use_it\":\"चल रहा: इस्तेमाल को खोलें\",\"qa_video\":\"QA + वीडियो\",\"rebase\":\"रीबेस करें\",\"rebase_conflicts\":\"रीबेस कॉन्फ़्लिक्ट\",\"rebase_failed\":\"रीबेस विफल\",\"rebase_name\":\"“{{name}}” को रीबेस करें?\",\"rebase_onto_main\":\"बेस ब्रांच पर रीबेस करो\",\"rebased_head\":\"रीबेस हो गया (HEAD {{head}})\",\"refresh\":\"रिफ़्रेश करें\",\"refresh_fleet\":\"फ़्लीट रीफ़्रेश करें\",\"remove\":\"हटाएं\",\"remove_closed_pr\":\"हटाएं (बंद PR)\",\"remove_name\":\"“{{name}}” को हटाएँ?\",\"remove_selected\":\"चयनित हटाएं\",\"removed\":\"हटाया गया\",\"removed_name\":\"{{name}} हटा दिया\",\"removes_worktrees_and_stops_pods_cannot_be_undon\":\"वर्कट्री हटा देता है और पॉड बंद कर देता है। इसे वापस नहीं लाया जा सकता।\",\"removing\":\"हटाया जा रहा है\",\"repoint_the_live_gateway_at_this_worktree_restar\":\"लाइव गेटवे यहाँ से चलाएँ (रीस्टार्ट)\",\"repoint_the_live_gateway_back_at_main_restarts_t\":\"लाइव गेटवे main से चलाएँ (रीस्टार्ट)\",\"restart\":\"पुनः आरंभ करें\",\"restart_failed\":\"पुनः आरंभ विफल\",\"restart_waits_for_removal\":\"एक हटाना चल रहा है। बाद में कोशिश करें।\",\"restart_gateway\":\"गेटवे रीस्टार्ट करें\",\"restart_gateway_2\":\"गेटवे पुनः आरंभ करें?\",\"restart_gateway_to_apply_the_new_build\":\"लागू करने को रीस्टार्ट करें\",\"restart_pending\":\"रीस्टार्ट बाकी\",\"restart_pod\":\"पॉड पुनः आरंभ करें\",\"restarted_name\":\"{{name}} रीस्टार्ट हो गया\",\"restarting_completes_the_pending_cutover_boots\":\"“{{staged}}” पर रीस्टार्ट, मौजूदा चेकआउट पर नहीं।\",\"restarting_reconnecting\":\"पुनः आरंभ हो रहा है — फिर कनेक्ट हो रहा है…\",\"rows_count_one\":\"{{n}} पंक्ति\",\"rows_count_other\":\"{{n}} पंक्तियां\",\"rows_filtered_count_one\":\"{{shown}} / {{n}} पंक्ति\",\"rows_filtered_count_other\":\"{{shown}} / {{n}} पंक्तियां\",\"scanning_merged\":\"मर्ज्ड खोजे जा रहे हैं…\",\"select\":\"{{name}} चुनो\",\"sort_behind\":\"क्रम: पीछे\",\"sort_name\":\"क्रम: नाम\",\"sort_recent\":\"क्रम: हाल का\",\"sort_status\":\"क्रम: स्थिति\",\"sort_worktrees\":\"वर्कट्री क्रमित करें\",\"stages_name_as_the_live_target_to_finish_the_undo\":\"`{{cmd}}` चलाने के बाद “{{name}}” उपयोग होगा।\",\"stages_the_code_behind_the_live_dashboard_manual\":\"`{{cmd}}` के बाद लाइव। बिल्ड वर्कट्री चाहिए।\",\"start\":\"शुरू करें\",\"starting\":\"शुरू हो रहा है…\",\"starting_pod_for_name_can_take_1_min\":\"{{name}} शुरू हो रहा… (~1 मिनट)\",\"stop_pod\":\"पॉड बंद करें\",\"stopped_name\":\"{{name}} बंद हो गया\",\"stopping_pod\":\"पॉड रोका जा रहा है\",\"swaps_the_code_behind_the_live_dashboard_to_this\":\"इस वर्कट्री पर गेटवे रीस्टार्ट करता है। बिल्ड चाहिए।\",\"switches_the_live_dashboard_back_to_name_and_restarts\":\"“{{name}}” पर गेटवे रीस्टार्ट करता है।\",\"sync_progress\":\"सिंक की प्रगति\",\"synced\":\"सिंक हो गया\",\"synced_restart_gateway_to_apply_the_new_build\":\"सिंक हुआ। लागू करने को रीस्टार्ट करें।\",\"syncing\":\"सिंक हो रहा है\",\"the_live_gateway_on_this_port_runs_from_this_che\":\"लाइव गेटवे यहाँ से चलता है\",\"the_primary_checkout_is_on_branch_not_base\":\"{{branch}} पर, {{base}} नहीं: Pull+Build अस्वीकार\",\"the_primary_checkout_this_fleet_is_discovered_fr\":\"मुख्य चेकआउट\",\"tickets\":\"टिकट:\",\"toggle_log\":\"लॉग दिखाएं/छिपाएं\",\"toggle_provision_log\":\"प्रोविज़न लॉग दिखाएं/छिपाएं\",\"token_mint_failed\":\"टोकन बनाना विफल\",\"total_disk_used_by_running_pod_homes\":\"पॉड होम की डिस्क\",\"uncommitted_changes\":\"बिना कमिट किए बदलाव\",\"undo_make_live_failed\":\"डैशबोर्ड को वापस नहीं ले जाया जा सका\",\"restore_installed_build\":\"इंस्टॉल किया गया बिल्ड बहाल करो\",\"live_target_pinned_notice\":\"डैशबोर्ड वर्कट्री से चल रहा है, इंस्टॉल किए गए बिल्ड से नहीं।\",\"restore_installed_build_confirm_restart\":\"डैशबोर्ड इंस्टॉल किए गए बिल्ड पर रीस्टार्ट होगा। वर्कट्री बनी रहेंगी।\",\"restore_installed_build_confirm_clear\":\"“लाइव करें” तैयार था पर चला नहीं, इसलिए कुछ रीस्टार्ट नहीं होगा।\",\"restore_installed_build_confirm_manual\":\"पूरा करने के लिए वर्कट्री फ़ोल्डर के बाहर टर्मिनल में {{cmd}} चलाएँ।\",\"restore_installed_build_failed\":\"इंस्टॉल किया गया बिल्ड बहाल नहीं हो सका\",\"restore_installed_build_stop_worktree\":\"वर्कट्री का उपयोग बंद करें\",\"restore_installed_restart_pending\":\"वर्कट्री अभी चल रही है। पूरा करने के लिए वर्कट्री फ़ोल्डर के बाहर {{cmd}} चलाएँ।\",\"undo_to_name\":\"{{name}} पर वापस जाएँ\",\"up_to_date_with_main\":\"main के साथ अद्यतन\",\"verifying\":\"सत्यापित किया जा रहा है\",\"waiting_for_the_new_gateway_process_the_page_rel\":\"लौटने पर पेज फिर लोड होगा।\",\"worktrees_created_under_a_previous_repository_na\":\"पुराने रेपो नाम से बना\",\"add_host\":\"होस्ट जोड़ें\",\"add_host_failed\":\"होस्ट नहीं जोड़ा जा सका\",\"api_key\":\"API कुंजी\",\"api_key_removed\":\"API कुंजी हटाई\",\"api_key_saved\":\"एक कुंजी सहेजी गई है।\",\"aws_profile\":\"AWS प्रोफ़ाइल\",\"branches\":\"ब्रांच\",\"host_kind\":\"होस्ट का प्रकार\",\"host_online\":\"ऑनलाइन\",\"host_starting\":\"शुरू हो रहा है\",\"hosts\":\"होस्ट\",\"hosts_unavailable\":\"होस्ट पढ़े नहीं जा सके\",\"no_aws_profiles\":\"कोई AWS प्रोफ़ाइल दर्ज नहीं\",\"no_branch_matches\":\"कोई मेल नहीं\",\"no_output_yet\":\"(अभी कोई आउटपुट नहीं)\",\"no_pod_running\":\"कोई पॉड नहीं चल रहा।\",\"pod_sign_in\":\"पॉड साइन-इन\",\"pods_on_host\":\"{{host}} पर पॉड\",\"pods_on_this_computer\":\"इस कंप्यूटर पर पॉड\",\"pr_state_draft\":\"ड्राफ़्ट\",\"region\":\"क्षेत्र\",\"remove_host_desc\":\"मशीन और उस पर सब कुछ मिटाता है। पूर्ववत नहीं।\",\"remove_host_failed\":\"होस्ट नहीं हटाया जा सका\",\"remove_host_name\":\"होस्ट {{name}} हटाएं\",\"remove_key\":\"कुंजी हटाएं\",\"replace_key\":\"कुंजी बदलें\",\"save\":\"सहेजें\",\"set_up\":\"सेट अप करें\",\"sign_in_api_key\":\"Kiro API कुंजी\",\"sign_in_failed\":\"पॉड साइन-इन सहेजा नहीं जा सका\",\"sign_in_help\":\"Kiro Crew कुंजी रखता है; वह फिर कभी नहीं दिखती।\",\"sign_in_host\":\"इस कंप्यूटर का साइन-इन\",\"sign_in_saved\":\"पॉड साइन-इन सहेजा गया\",\"sign_in_unavailable\":\"पॉड साइन-इन पढ़ा नहीं जा सका\",\"size\":\"आकार\",\"stage_merged\":\"मर्ज हुई\",\"stage_not_built\":\"बिल्ड नहीं\",\"stage_ready\":\"तैयार\",\"stage_ready_hint\":\"बिल्ड हुआ: पॉड शुरू करें\",\"stage_running\":\"चल रही है\",\"stage_unhealthy\":\"खराब\",\"start_pod\":\"पॉड शुरू करें\",\"this_computer\":\"यह कंप्यूटर\",\"host_pods_one\":\"{{n}} पॉड\",\"host_pods_other\":\"{{n}} पॉड\",\"sync_timed_out\":\"30 मिनट बाद समय खत्म\",\"prune_not_processed\":\"संसाधित नहीं\",\"logs_empty\":\"(खाली)\",\"notes\":\"सूचनाएँ\",\"pr_number_state\":\"#{{number}} {{state}}\",\"notes_count_one\":\"{{n}} सूचना\",\"notes_count_other\":\"{{n}} सूचनाएँ\",\"host_cancelled\":\"रद्द किया गया\",\"host_failed\":\"विफल\",\"host_label\":\"नाम (वैकल्पिक)\",\"host_launch_started\":\"लॉन्च शुरू (~10 मिनट)\",\"host_limit_reached\":\"होस्ट सीमा पूरी। पहले एक हटाएं।\",\"host_needs_sign_in\":\"आपके साइन इन की प्रतीक्षा\",\"host_removed_when\":\"{{when}} हटाया जाएगा\",\"host_removing\":\"{{name}} हटाया जा रहा है\",\"host_stopped\":\"रुका हुआ\",\"hosts_need_newer\":\"होस्ट के लिए नया Kiro Crew चाहिए\",\"hosts_not_approved\":\"Apps में Dev Fleet की नई पहुँच स्वीकृत करें।\",\"lifetime_hours\":\"अवधि (घंटे)\",\"profile_registered\":\"प्रोफ़ाइल {{name}} पंजीकृत हुई\",\"profiles_cannot_list\":\"प्रोफ़ाइल के लिए AWS CLI v2 चाहिए\",\"profiles_unavailable\":\"AWS प्रोफ़ाइलें पढ़ी नहीं जा सकीं\",\"region_placeholder\":\"प्रोफ़ाइल का क्षेत्र\",\"register_profile_failed\":\"प्रोफ़ाइल पंजीकृत नहीं हो सकी\",\"remove_host\":\"मशीन मिटाएँ\",\"sign_in_needs_newer\":\"नया Kiro Crew चाहिए\",\"sign_in_not_approved\":\"Apps में Dev Fleet की नई पहुँच स्वीकृत करें।\",\"step_connect\":\"कनेक्ट हो रहा है\",\"step_preflight\":\"जाँच हो रही है\",\"step_provision\":\"प्रावधान हो रहा है\",\"step_signin\":\"साइन इन हो रहा है\",\"host_up_unsigned\":\"चालू, साइन इन नहीं\",\"host_sign_in_with_key\":\"API कुंजी से साइन इन\",\"pod_open_forward\":\"{{name}} {{host}} पर खुला (2 h लिंक)\",\"pod_starting_on_host\":\"{{host}} पर {{name}} शुरू ({{commit}})\",\"pod_dirty_not_shipped\":\"{{name}} के बिना कमिट बदलाव नहीं भेजे\",\"remote_phase\":\"{{host}} पर: {{phase}}\",\"remote_failed\":\"पॉड शुरू नहीं हुआ।\",\"host_removing_state\":\"हटाया जा रहा है\",\"host_removal_failed\":\"हटाना विफल\",\"host_removal_retry\":\"प्रयास: {{n}}\",\"host_pods_of_max\":\"{{max}} में से {{n}} पॉड\",\"host_pod_limit\":\"होस्ट भरा ({{n}} / {{max}} पॉड)\",\"remote_link_open\":\"लिंक खुला है, {{when}} बंद होगा\",\"close_link\":\"लिंक बंद करें\",\"link_closed\":\"{{name}} का लिंक बंद\",\"host_not_ready_note\":\"{{host}} अभी ऑनलाइन नहीं।\",\"pods_limits_not_enforced\":\"पॉड सीमा नहीं\",\"pods_unreadable\":\"पॉड पढ़े नहीं जा सके: {{reason}}\",\"host_pods_unknown\":\"पॉड अज्ञात\",\"machine_name\":\"मशीन का नाम\",\"machine_name_after\":\"{{prefix}} के बाद मशीन का नाम\",\"machine_name_rule\":\"{{prefix}} के बाद, अधिकतम {{max}} अक्षर\",\"machine_name_none_fits\":\"इस लेन में कोई नाम फ़िट नहीं\",\"host_failed_note\":\"{{host}} विफल। साइडबार में हटाएं।\",\"pod_process_died\":\"प्रक्रिया बंद हो गई\",\"pod_process_died_hint\":\"क्रैश या बंद किया गया। पॉड शुरू करें फिर चलाएगा।\",\"host_code_help\":\"साइन-इन पेज पर यह कोड डालें।\",\"host_code_open\":\"साइन-इन पेज खोलें\",\"host_code_new\":\"नया कोड दिखाएँ\",\"host_code_signed_in\":\"पहले से साइन इन।\",\"host_code_not_waiting\":\"कोई साइन-इन लंबित नहीं।\",\"host_code_unreadable\":\"कोई कोड नहीं मिला।\",\"host_code_settings\":\"Remote Crew सेटिंग्स\",\"host_sign_in_legend\":\"Kiro में साइन इन करें\",\"host_sign_in_with_code\":\"कोड से साइन इन\",\"host_sign_in_skip\":\"साइन आउट रहने दें\",\"no_aws_profiles_anywhere\":\"कोई AWS प्रोफ़ाइल नहीं। पहले aws configure चलाएँ।\",\"pod_state_unknown\":\"स्थिति अज्ञात\",\"pod_state_unknown_hint\":\"पॉड पढ़े नहीं जा सके\",\"sign_in_in_effect\":\"लागू\",\"sign_in_key_works\":\"काम करता है\",\"sign_in_key_missing\":\"कुंजी नहीं\",\"sign_in_host_works\":\"काम करता है\",\"sign_in_host_needs\":\"साइन इन और प्रीव्यू चाहिए\",\"new_pod_from_source\":\"सोर्स से नया पॉड\",\"source_help\":\"{{host}} पर शुरू होता है।\",\"source_search\":\"ब्रांच, #PR या कमिट\",\"source_choose\":\"सोर्स\",\"source_use_typed\":\"{{text}} इस्तेमाल करें\",\"source_group_channels\":\"चैनल\",\"source_group_insider\":\"Insider वर्शन\",\"source_group_stable\":\"स्टेबल वर्शन\",\"source_group_lts\":\"LTS वर्शन\",\"source_group_configured\":\"कॉन्फ़िगर किए गए चैनल\",\"source_group_prs\":\"खुले पुल रिक्वेस्ट\",\"source_group_branches\":\"ब्रांच\",\"source_main_sub\":\"नवीनतम कमिट, {{commit}}\",\"source_nightly_sub\":\"{{commit}} पर main, बिल्ड {{built}}\",\"source_newest\":\"नवीनतम: {{version}}\",\"source_channel_pinned\":\"{{label}}: पिन कमिट\",\"source_channel_empty\":\"कोई वर्शन सूचीबद्ध नहीं\",\"source_channel_skipped\":\"चैनल छोड़ा: {{reason}}\",\"source_owner_only_remote\":\"सिर्फ़ मालिक (रिमोट {{remote}})\",\"source_pr_by\":\"{{author}} द्वारा\",\"source_fork\":\"फ़ोर्क\",\"source_fork_confirm\":\"{{author}} का फ़ोर्क #{{number}} ({{commit}}) आपके रूप में चलेगा। फिर भी चलाएँ।\",\"source_fork_no_head\":\"#{{number}} का हेड कमिट पढ़ा नहीं जा सका, इसलिए यह शुरू नहीं होगा।\",\"source_more_rows\":\"{{n}} और: छाँटने को टाइप करें\",\"source_older\":\"पुराने: वर्ज़न टाइप करें, जैसे stable:0.9.0\",\"source_no_gh\":\"PR देखने को gh में साइन इन करें\",\"source_reset_needed\":\"Windows पॉड रीस्टार्ट नहीं हो सकता। अपडेट करने से उसका डेटा मिट जाता है।\",\"source_reset_go\":\"डेटा मिटाकर रीस्टार्ट करें\",\"source_list_failed\":\"स्रोत नहीं मिले\",\"source_stop_after\":\"इसके बाद रुकें\",\"source_stop_worktree\":\"केवल वर्कट्री\",\"source_stop_build\":\"बिल्ड करें, शुरू न करें\",\"source_stop_start\":\"बिल्ड करें और शुरू करें\",\"source_remote_builds\":\"{{host}} बिल्ड करेगा\",\"source_existing\":\"{{name}} अपडेट, सिर्फ़ फ़ास्ट-फ़ॉरवर्ड\",\"source_build_note\":\"जारी बिल्ड नहीं\",\"source_start\":\"बिल्ड करें और शुरू करें\",\"source_build\":\"बिल्ड करें\",\"source_make_worktree\":\"वर्कट्री बनाएँ\",\"source_update_rebuild\":\"अपडेट करें और दोबारा बिल्ड करें\",\"source_start_failed\":\"शुरू नहीं हो सका\",\"source_steps\":\"चरण\",\"source_job_head\":\"{{host}} पर {{source}}\",\"source_step_resolve\":\"कमिट ढूँढें\",\"source_step_fetch\":\"फ़ेच करें\",\"source_step_worktree\":\"वर्कट्री\",\"source_step_build\":\"बिल्ड\",\"source_step_start\":\"पॉड शुरू करें\",\"source_state_pending\":\"प्रतीक्षा में\",\"source_state_active\":\"चल रहा है\",\"source_state_done\":\"पूरा\",\"source_state_skipped\":\"छोड़ा गया\",\"source_state_failed\":\"विफल\",\"source_done_up\":\"पॉड {{name}} चालू है।\",\"source_done_stopped\":\"{{name}} तैयार, शुरू नहीं\",\"source_ended_ok\":\"{{name}} तैयार है\",\"source_moved\":\"{{name}} बदला: {{at}} → {{now}}\",\"source_pull_rebuild\":\"पुल करें और दोबारा बिल्ड करें\",\"sign_in_host_login\":\"इस कंप्यूटर का Kiro Crew साइन-इन\",\"sign_in_reason_locked\":\"इस बिल्ड ने लॉक किया\",\"sign_in_reason_not_signed_in\":\"इस कंप्यूटर पर साइन इन करें\",\"sign_in_reason_no_lend\":\"Apps में स्वीकृत करें\",\"sign_in_reason_not_allowed\":\"चालू करने को सहेजें\",\"sign_in_reason_unknown\":\"काम नहीं करता\",\"host_code_lapsed\":\"कोड की अवधि खत्म\",\"host_code_left\":\"{{n}} सेकंड बाकी\",\"host_code_ran_out\":\"कोड की अवधि खत्म\",\"host_pod_key_sent\":\"पॉड कुंजी भेजी\",\"host_pods_signed_in_too\":\"इसके पॉड भी साइन इन\",\"host_pods_not_signed_in\":\"इसके पॉड साइन इन नहीं\",\"pod_problem_locked\":\"साइन आउट: इस बिल्ड ने लॉक किया\",\"pod_problem_not_allowed\":\"साइन आउट: पॉड साइन-इन चुनें\",\"pod_problem_no_lend_grant\":\"साइन आउट: Apps में स्वीकृत करें\",\"pod_problem_no_host_gateway\":\"साइन आउट: Kiro Crew चलने पर रीस्टार्ट करें\",\"pod_problem_host_not_signed_in\":\"साइन आउट: इस कंप्यूटर पर साइन इन करें\",\"sign_in_not_set_up\":\"सेट अप नहीं\",\"sign_in_old_host_on\":\"सेट अप नहीं: सिर्फ़ प्रीव्यू चालू होने पर।\",\"sign_in_old_host_off\":\"सेट अप नहीं: नए पॉड साइन आउट शुरू होंगे।\",\"sign_in_open_apps\":\"Apps में Dev Fleet खोलें\",\"sign_in_recheck\":\"फिर से जाँचें\",\"host_elapsed_min\":\"{{n}} मिनट\",\"host_state_step\":\"{{state}}: {{step}}, {{elapsed}}\",\"host_state_step_only\":\"{{state}}: {{step}}\",\"reason_details\":\"विवरण\",\"remote_row_clean\":\"कुछ भी पीछे नहीं छूटा\",\"remote_row_commit\":\"भेजा गया {{commit}}\",\"remote_row_dirty\":\"बिना कमिट बदलाव नहीं भेजे\",\"remote_row_phase\":\"चरण: {{phase}}\",\"remote_stuck_job\":\"{{n}} मिनट से {{phase}}; होस्ट जॉब रुका।\",\"remote_stuck_phase\":\"{{n}} मिनट से {{phase}}, बदलाव नहीं।\",\"remote_stuck_title\":\"पॉड शायद अटका\",\"pods_limits_tip\":\"यहाँ systemd नहीं: मेमोरी, CPU और टास्क सीमा बंद, क्रैश पॉड बंद रहता है।\",\"source_build_tip\":\"अगला वर्ज़न और सोर्स बिल्ड दिखाता है, और इस कंप्यूटर का इंजन चलाता है।\",\"host_removing_for\":\"हटाया जा रहा है, {{n}} सेकंड\",\"remote_job_gone\":\"होस्ट जॉब खत्म हुआ।\",\"remote_phase_timed_out\":\"चरण का समय खत्म।\",\"remote_job_stopped\":\"होस्ट जॉब रोका गया।\",\"already_running\":\"पहले से चल रहा है\",\"already_stopped\":\"पहले से बंद\",\"recorded_for_next_boot\":\"चलता छोड़ा; अगली बार शुरू होने पर लागू\",\"already_gone\":\"पहले से हटाया गया\",\"provision_elsewhere\":\"कहीं और बन रहा है\",\"live_changed_elsewhere\":\"कहीं और बदला गया\",\"add_host_billed\":\"आपके खाते में बिल वाली मशीन\",\"host_count_of_max\":\"{{max}} में से {{live}}\",\"removed_after_h\":\"{{hours}} घंटे बाद हटाई जाएगी\",\"hours_short\":\"{{n}} घं\",\"host_options\":\"विकल्प\",\"profile_new\":\"नया\",\"pod_reading\":\"पढ़ा जा रहा है\",\"pod_sign_in_host\":\"होस्ट साइन-इन\",\"pod_sign_in_api_key\":\"API कुंजी\",\"pod_sign_in_host_login\":\"यह कंप्यूटर\",\"pod_sign_in_none\":\"साइन आउट\",\"host_nothing_created\":\"कुछ नहीं बना\",\"host_forget\":\"भूलें\",\"host_forget_at\":\"भूलें {{when}}\",\"host_may_remain\":\"इनका खर्च अभी भी हो सकता है।\",\"host_not_forgotten\":\"नहीं भूला गया\",\"host_removal_next\":\"अगला {{when}}\",\"checkout_set_label\":\"checkout चुनें\",\"host_removing_note\":\"{{host}} हटाया जा रहा है।\",\"host_removal_failed_note\":\"{{host}} हटाना विफल। Kiro Crew फिर कोशिश करेगा।\",\"pod_host_removing\":\"होस्ट हटाया जा रहा है\",\"remote_sent\":\"{{size}} भेजा, {{s}} सेकंड\",\"remote_sent_thin\":\"पतला पैक\",\"remote_sent_whole\":\"पूरा पैक\",\"remote_sent_nothing\":\"होस्ट पर पहले से है\",\"remote_sent_public\":\"सार्वजनिक main से\",\"remote_pack_whole\":\"पूरा भेजा: यहाँ ऑब्जेक्ट नहीं हैं।\",\"change\":\"बदलें\",\"checkout_path\":\"पथ\",\"checkout_env_override\":\"KIROCREW_DEVFLEET_REPO इसे बदल देता है।\",\"checkout_own_risk\":\"Kiro Crew चलाता है: Pull+Build इसे फिर बनाएगा।\",\"fetch_bases_offer\":\"लाएँ, अगली बार कम भेजें\",\"fetch_bases_what\":\"{{n}} संस्करण, ~{{mib}} MiB\",\"fetch_bases_on\":\"पहले लाना: चालू\",\"turn_off\":\"बंद करें\",\"nothing_sent\":\"कुछ नहीं भेजा\",\"sent_size\":\"{{size}} भेजा\",\"rebuilding\":\"फिर से बन रहा है\",\"new_machine\":\"नई मशीन\",\"existing_machine\":\"मौजूदा मशीन\",\"ssh_destination\":\"SSH पता\",\"ssh_destination_placeholder\":\"उपनाम या user@host\",\"ssh_port\":\"पोर्ट\",\"can_run_pods\":\"Pod चला सकता है\",\"cannot_run_pods\":\"Pod नहीं चला सकता\",\"run_in_terminal\":\"अपने टर्मिनल में चलाएँ\",\"copy\":\"कॉपी\",\"key_not_checked_details\":\"आपका ssh कॉन्फ़िगरेशन इस होस्ट की कुंजी नहीं जाँचता।\",\"not_ready\":\"तैयार नहीं\",\"detach_host_name\":\"{{name}} अलग करें\",\"detach_keeps\":\"अलग करने पर मशीन और फ़ाइलें रहती हैं।\",\"also_delete_pods_folder\":\"होस्ट Pod फ़ोल्डर भी हटाएँ\",\"detach\":\"अलग करें\",\"host_detached\":\"{{name}} अलग किया\",\"host_other_app\":\"किसी दूसरे ऐप के लिए जुड़ा\",\"attach_user_tip\":\"SSH उपयोगकर्ता की प्रतीक्षा\",\"pod_sign_in_differs_tip\":\"Pod के लिए {{mode}} तय है\",\"key_remove_pending\":\"कुंजी हटाना बाकी\",\"key_acknowledge\":\"इसे कुंजी लेने दें\",\"owner_must_read\":\"इसकी पुष्टि मशीन के मालिक को करनी होगी:\",\"provider\":\"प्रदाता\",\"billed_for\":\"बिल: {{what}}\",\"size_vcpu\":\"{{n}} vCPU\",\"size_gb\":\"{{n}} GB\",\"inferred_not_fetched\":\"जब तक आप इसे नहीं चुनते, कुछ भी लाया या बदला नहीं जाता।\",\"not_fetched\":\"लाया नहीं गया\",\"host_attached\":\"मशीन जुड़ गई\",\"host_attached_no_pods\":\"मशीन जुड़ गई, पर अभी pod नहीं चला सकती\",\"detach_stops_pods_one\":\"वहाँ इसका pod रोका जाएगा।\",\"detach_stops_pods_other\":\"वहाँ इसके {{count}} pod रोके जाएँगे।\",\"host_failed_still_bills\":\"मशीन हटाए जाने तक चलती और बिल होती रहेगी\",\"host_not_listed\":\"यह host अभी सूची में नहीं है।\"},\"coreNotices\":{\"attach_notice\":\"वहाँ का pod {{user}} के रूप में चलता है और उस उपयोगकर्ता की फ़ाइलें पढ़ और बदल सकता है।\",\"attach_key_notice\":\"वहाँ का pod {{user}} के रूप में चलता है, उस उपयोगकर्ता की फ़ाइलें पढ़ और बदल सकता है, और pod की Kiro API कुंजी पाता है।\"}}")
	},
	it: {
		api: { "client": {
			"proxy_challenge_reload": "Il proxy di accesso ha rifiutato. Ricarica la scheda.",
			"server_temporarily_unavailable_http_status": "Server non disponibile (HTTP {{status}})"
		} },
		apps: {
			"backend": {
				"restart_exhausted_message_many": "Riavvio fallito {{count}} volte. Spegni e riaccendi {{app}}.",
				"restart_exhausted_message_one": "Riavvio fallito {{count}} volta. Spegni e riaccendi {{app}}.",
				"restart_exhausted_message_other": "Riavvio fallito {{count}} volte. Spegni e riaccendi {{app}}.",
				"restart_exhausted_title": "{{app}} non riesce a riavviarsi"
			},
			"devFleet": { "manifest": {
				"display_name": "Dev Fleet",
				"page_label": "Dev Fleet"
			} }
		},
		pages: /* @__PURE__ */ JSON.parse("{\"devFleetPage\":{\"applies_the_last_pull_build_the_dashboard_will_b\":\"Applica l'ultimo Pull+Build. La pagina si riconnette.\",\"backend_unavailable\":\"Backend non disponibile\",\"branch\":\"Branch:\",\"build_finished_restarting_gateway\":\"Compilato. Riavvio…\",\"build_pending\":\"build in attesa\",\"build_pending_restart_gateway_to_apply_kirocrew\":\"Riavvia il gateway per applicare\",\"building\":\"Build in corso…\",\"built_but_pods_cannot_run_on_this_host_preview_i\":\"Compilato; qui i pod non girano\",\"cancel\":\"Annulla\",\"cancel_staged_cutover\":\"Annulla il passaggio preparato\",\"cancel_staged_cutover_2\":\"Annullare il passaggio preparato?\",\"cannot_remove_the_main_worktree\":\"Impossibile rimuovere il worktree principale\",\"cannot_resolve_worktree_path_for_name\":\"Nessun percorso per {{name}}\",\"close\":\"Chiudi\",\"closed_has_unmerged_commits\":\"Chiusa, commit non in main\",\"closed_pr_not_on_main_hint\":\"Chiusa, non unita: rimuoverla la cancella per sempre.\",\"collapse\":\"Comprimi\",\"commits\":\"Commit:\",\"commits_behind_main_2_many\":\"{{count}} commit di ritardo rispetto a main\",\"commits_behind_main_2_one\":\"{{count}} commit di ritardo rispetto a main\",\"commits_behind_main_2_other\":\"{{count}} commit di ritardo rispetto a main\",\"confirm\":\"Conferma\",\"conflicts_aborted\":\"Conflitti — interrotto\",\"create_release_worktree\":\"Worktree dell'ultima stable\",\"created_recently\":\"creato di recente\",\"current_step\":\"passaggio corrente\",\"cutover_staged_run_cmd_to_finish_or_cancel\":\"Attivo dopo `{{cmd}}`, o annulla dal menu\",\"cutover_staged_run_the_restart_command_to_finish\":\"Attivo dopo `{{cmd}}`\",\"delete_anyway\":\"Elimina comunque\",\"design_docs\":\"Documenti di progettazione:\",\"dev_fleet\":\"Dev Fleet\",\"discard_untracked_files\":\"Cancella anche {{count}} file non tracciati: {{files}}\",\"discovery_error\":\"Errore di rilevamento\",\"disk\":\"Disco:\",\"disk_usage_unavailable\":\"Utilizzo del disco non disponibile\",\"disk_worktrees\":\"Disco (worktree)\",\"dismiss\":\"Ignora\",\"dismiss_sync_status\":\"Ignora lo stato della sincronizzazione\",\"empty_worktree_cannot_be_undone\":\"Vuoto. Irreversibile.\",\"expand\":\"Espandi\",\"failed\":\"Non riuscito\",\"failed_to_load_logs\":\"Caricamento dei log non riuscito\",\"fetches_latest_main_and_replays_refused_if_dirty\":\"Riapplica sull'ultimo main. Si interrompe in caso di conflitto.\",\"filter_worktrees\":\"Filtra i worktree…\",\"filter_worktrees_2\":\"Filtra i worktree\",\"finished\":\"Completato\",\"force_remove\":\"Forza rimozione di {{name}}\",\"force_remove_confirm_desc_many\":\"Cancella il lavoro non unito di {{count}} worktree. Irreversibile.\",\"force_remove_confirm_desc_one\":\"Cancella il lavoro non unito di {{count}} worktree. Irreversibile.\",\"force_remove_confirm_desc_other\":\"Cancella il lavoro non unito di {{count}} worktree. Irreversibile.\",\"force_remove_confirm_title\":\"Forzare la rimozione dei worktree?\",\"force_remove_warning\":\"Rimuovere cancella per sempre il lavoro non unito.\",\"gateway_did_not_come_back_within_60s_reload_the\":\"Gateway non tornato dopo 60 s. Ricarica la pagina.\",\"gateway_restarted_mid_sync_run_lost_check_git_st\":\"Gateway riavviato durante il sync. Ripeti Pull+Build.\",\"git_status_failed\":\"git status non riuscito\",\"has_unmerged_work_removing_deletes_permanently\":\"Lavoro non unito: rimuoverlo lo cancella.\",\"hide_legacy_worktrees\":\"Nascondi {{n}} worktree legacy\",\"hide_logs\":\"Nascondi i log\",\"issues\":\"Issue:\",\"keep_cutover\":\"Mantieni il passaggio\",\"keeps_name_the_live_target_and_discards_the_stag\":\"“{{name}}” resta attivo; il passaggio a “{{staged}}” è annullato.\",\"keeps_the_live_checkout_the_live_target_and_disc\":\"Annulla il passaggio a {{staged}}\",\"keeps_this_checkout_the_live_target_and_discards\":\"Annulla il passaggio a “{{staged}}”\",\"kept\":\"Mantenuto\",\"kept_discard_untracked_hint\":\"Selezionare una riga di bozze cancella i suoi file.\",\"kept_force_hint\":\"Seleziona per forzare: cancella lavoro non unito.\",\"legacy_worktrees_hidden_show\":\"{{n}} worktree legacy nascosti · Mostra\",\"live\":\"in diretta\",\"live_checkout_changed_to_name\":\"Attivo: “{{name}}”\",\"live_state_unknown\":\"Stato live non disponibile\",\"live_state_unknown_help\":\"Checkout attivo sconosciuto. Chiedi prima di attivare.\",\"live_unverified\":\"in diretta?\",\"load_pod_logs\":\"Carica i log del pod\",\"loading\":\"Caricamento…\",\"log\":\"log ▴\",\"log_2\":\"log ▾\",\"main\":\"· main\",\"make_live\":\"Rendi attivo\",\"make_live_failed\":\"Attivazione non riuscita\",\"make_name_live\":\"Rendere attivo «{{name}}»?\",\"make_live_runs_path\":\"Il prossimo avvio usa {{path}}.\",\"marked_live_but_this_install_cant_confirm_it\":\"Installazione pacchettizzata: non confermato\",\"more_actions\":\"Altre azioni\",\"no_candidates_found\":\"Nessun candidato trovato.\",\"no_checkout_found\":\"Nessun checkout di {{productName}} trovato\",\"no_commits_stale\":\"nessun commit, obsoleto\",\"no_venv_ui_build_yet_provision_builds_this_workt\":\"Non compilato: il provisioning lo compila\",\"no_worktrees_found\":\"Nessun worktree trovato\",\"nothing_selected\":\"Nessuna selezione\",\"nothing_to_prune\":\"Niente da eliminare\",\"nothing_under_the_worktrees_root_yet\":\"Ancora nessun worktree\",\"open\":\"Apri\",\"orphan_pods_label\":\"Home di pod orfani: {{value}}\",\"parked_on_branch\":\"Fermo su {{branch}}\",\"pending\":\"In attesa\",\"pod_cpu\":\"CPU: {{value}}\",\"pod_cpu_usage\":\"Utilizzo CPU del pod\",\"pod_home_disk\":\"Disco home dei pod: {{value}}\",\"pod_home_size\":\"Home del pod: {{value}}\",\"pod_homes_left_on_disk_with_no_live_pod\":\"Home di pod senza pod\",\"pod_memory\":\"Memoria: {{value}}\",\"pod_memory_of_ceiling\":\"Memoria usata / limite\",\"pod_running_on\":\"Pod: in esecuzione su :\",\"pod_start_failed\":\"Avvio del pod non riuscito\",\"pod_task_chip_many\":\"{{n}} task\",\"pod_task_chip_one\":\"{{n}} task\",\"pod_task_chip_other\":\"{{n}} task\",\"pod_task_count\":\"Task del pod\",\"pod_tasks\":\"Task: {{value}}\",\"pod_up_name\":\"Pod attivo: {{name}}\",\"pods_are_unavailable_on_this_host\":\"Pod non disponibili qui\",\"pr\":\"PR:\",\"pr_closed_but_branch_has_newer_commits\":\"Chiusa, commit più recenti\",\"pr_closed_but_verification_unavailable_retry\":\"PR chiusa, non verificata: riprova\",\"pr_closed_not_on_main\":\"PR chiusa — non è su main\",\"pr_closed_uncommitted_changes\":\"PR chiusa — modifiche non salvate\",\"pr_merged\":\"PR unita\",\"pr_merged_but_new_commits_pushed_after_merge\":\"Unita, poi nuovi commit\",\"pr_merged_but_verification_unavailable_retry\":\"PR unita, non verificata: riprova\",\"pr_merged_safe_to_remove_runs_git_worktree_remov\":\"PR unita: rimozione sicura. Irreversibile.\",\"pr_merged_uncommitted_changes\":\"PR unita, modifiche non committate\",\"pr_open_or_unmerged_commits\":\"PR aperta o commit non uniti\",\"pr_state_closed\":\"chiusa\",\"pr_state_merged\":\"unita\",\"pr_state_open\":\"aperta\",\"protected_worktree\":\"Protetto: main o attivo\",\"provision\":\"Esegui il provisioning\",\"provision_failed\":\"Provisioning non riuscito\",\"provision_failed_exit_code\":\"Provisioning non riuscito (uscita {{code}})\",\"provision_failed_status\":\"Provisioning non riuscito ({{status}})\",\"provision_failed_to_start\":\"Avvio del provisioning non riuscito\",\"provision_polling_timed_out_check_pod_logs\":\"Provisioning scaduto. Controlla i log del pod.\",\"provision_timed_out\":\"Timeout del provisioning\",\"provisioned\":\"Provisioning eseguito\",\"provisioning\":\"Provisioning\",\"prune_complete\":\"Eliminazione completata\",\"prune_failed_count_many\":\"Eliminazione: {{count}} non riusciti\",\"prune_failed_count_one\":\"Eliminazione: {{count}} non riuscito\",\"prune_failed_count_other\":\"Eliminazione: {{count}} non riusciti\",\"prune_failed_to_start\":\"Avvio dell'eliminazione non riuscito\",\"prune_merged\":\"Elimina i worktree uniti\",\"prune_preview_failed\":\"Anteprima dell'eliminazione non riuscita\",\"prune_worktrees\":\"Elimina i worktree\",\"pruned_worktrees_many\":\"{{count}} worktree eliminati\",\"pruned_worktrees_one\":\"{{count}} worktree eliminato\",\"pruned_worktrees_other\":\"{{count}} worktree eliminati\",\"pruned_worktrees_some_failed_many\":\"{{count}} worktree eliminati ({{failed}} non riusciti)\",\"pruned_worktrees_some_failed_one\":\"{{count}} worktree eliminato ({{failed}} non riusciti)\",\"pruned_worktrees_some_failed_other\":\"{{count}} worktree eliminati ({{failed}} non riusciti)\",\"pruning_worktrees\":\"Eliminazione dei worktree\",\"pull_build_2\":\"Pull+Build\",\"pull_build_failed\":\"Pull+build non riuscito\",\"pull_build_failed_exit_code_detail\":\"Pull+Build non riuscito (uscita {{code}}): {{detail}}\",\"pull_build_failed_to_start\":\"Avvio di Pull+Build non riuscito\",\"pull_build_main\":\"Pull + build di main\",\"pulls_main_and_rebuilds_6_min_does_not_restart\":\"Scarica main e ricompila (~6 min). Nessun riavvio.\",\"pulls_main_rebuilds_then_restarts_keep_page_open\":\"Scarica main, ricompila (~6 min), poi riavvia.\",\"purpose\":\"Scopo:\",\"qa_pod_is_running_but_failing_its_health_check\":\"In esecuzione, controllo di salute fallito\",\"qa_pod_is_running_click_open_to_use_it\":\"In esecuzione: Apri per usarlo\",\"qa_video\":\"QA + video\",\"rebase\":\"Rebase\",\"rebase_conflicts\":\"Conflitti di rebase\",\"rebase_failed\":\"Rebase non riuscito\",\"rebase_name\":\"Eseguire il rebase di «{{name}}»?\",\"rebase_onto_main\":\"Rebase sul branch di base\",\"rebased_head\":\"Rebase eseguito (HEAD {{head}})\",\"refresh\":\"Aggiorna\",\"refresh_fleet\":\"Aggiorna la fleet\",\"remove\":\"Rimuovi\",\"remove_closed_pr\":\"Rimuovi (PR chiusa)\",\"remove_name\":\"Rimuovere «{{name}}»?\",\"remove_selected\":\"Rimuovi i selezionati\",\"removed\":\"Rimosso\",\"removed_name\":\"{{name}} rimosso\",\"removes_worktrees_and_stops_pods_cannot_be_undon\":\"Rimuove i worktree e arresta i pod. Operazione irreversibile.\",\"removing\":\"Rimozione\",\"repoint_the_live_gateway_at_this_worktree_restar\":\"Esegui il gateway attivo da qui (riavvia)\",\"repoint_the_live_gateway_back_at_main_restarts_t\":\"Esegui il gateway attivo da main (riavvia)\",\"restart\":\"Riavvia\",\"restart_failed\":\"Riavvio non riuscito\",\"restart_waits_for_removal\":\"Una rimozione è in corso. Riprova dopo.\",\"restart_gateway\":\"Riavvia il gateway\",\"restart_gateway_2\":\"Riavviare il gateway?\",\"restart_gateway_to_apply_the_new_build\":\"riavvia per applicare\",\"restart_pending\":\"Riavvio in sospeso\",\"restart_pod\":\"Riavvia il pod\",\"restarted_name\":\"{{name}} riavviato\",\"restarting_completes_the_pending_cutover_boots\":\"Riavvia su “{{staged}}”, non sul checkout attuale.\",\"restarting_reconnecting\":\"Riavvio — riconnessione…\",\"rows_count_many\":\"{{n}} righe\",\"rows_count_one\":\"{{n}} riga\",\"rows_count_other\":\"{{n}} righe\",\"rows_filtered_count_many\":\"{{shown}} / {{n}} righe\",\"rows_filtered_count_one\":\"{{shown}} / {{n}} riga\",\"rows_filtered_count_other\":\"{{shown}} / {{n}} righe\",\"scanning_merged\":\"Ricerca dei worktree uniti…\",\"select\":\"Seleziona {{name}}\",\"sort_behind\":\"Ordinamento: in ritardo\",\"sort_name\":\"Ordinamento: nome\",\"sort_recent\":\"Ordinamento: recenti\",\"sort_status\":\"Ordinamento: stato\",\"sort_worktrees\":\"Ordina i worktree\",\"stages_name_as_the_live_target_to_finish_the_undo\":\"Usa “{{name}}” dopo `{{cmd}}`.\",\"stages_the_code_behind_the_live_dashboard_manual\":\"Attivo dopo `{{cmd}}`. Serve un worktree compilato.\",\"start\":\"Avvia\",\"starting\":\"avvio…\",\"starting_pod_for_name_can_take_1_min\":\"Avvio di {{name}}… (~1 min)\",\"stop_pod\":\"Arresta il pod\",\"stopped_name\":\"{{name}} arrestato\",\"stopping_pod\":\"Arresto del pod\",\"swaps_the_code_behind_the_live_dashboard_to_this\":\"Riavvia il gateway su questo worktree. Serve una build.\",\"switches_the_live_dashboard_back_to_name_and_restarts\":\"Riavvia il gateway su “{{name}}”.\",\"sync_progress\":\"Avanzamento della sincronizzazione\",\"synced\":\"Sincronizzato\",\"synced_restart_gateway_to_apply_the_new_build\":\"Sincronizzato. Riavvia per applicare.\",\"syncing\":\"Sincronizzazione in corso\",\"the_live_gateway_on_this_port_runs_from_this_che\":\"Il gateway attivo gira da qui\",\"the_primary_checkout_is_on_branch_not_base\":\"Su {{branch}}, non {{base}}: Pull+Build rifiutato\",\"the_primary_checkout_this_fleet_is_discovered_fr\":\"Checkout principale\",\"tickets\":\"Ticket:\",\"toggle_log\":\"Attiva/disattiva il log\",\"toggle_provision_log\":\"Attiva/disattiva il log del provisioning\",\"token_mint_failed\":\"Generazione del token non riuscita\",\"total_disk_used_by_running_pod_homes\":\"Disco delle home dei pod\",\"uncommitted_changes\":\"modifiche non committate\",\"undo_make_live_failed\":\"Impossibile riportare il dashboard alla versione precedente\",\"restore_installed_build\":\"Ripristina la build installata\",\"live_target_pinned_notice\":\"La dashboard usa un worktree, non la build installata.\",\"restore_installed_build_confirm_restart\":\"Riavvia la dashboard sulla build installata. I worktree restano.\",\"restore_installed_build_confirm_clear\":\"“Rendi attivo” era pronto ma mai applicato: nulla si riavvia.\",\"restore_installed_build_confirm_manual\":\"Per finire, esegui {{cmd}} in un terminale fuori dai worktree.\",\"restore_installed_build_failed\":\"Impossibile ripristinare la build installata\",\"restore_installed_build_stop_worktree\":\"Non usare più il worktree\",\"restore_installed_restart_pending\":\"Il worktree è ancora attivo. Per finire, esegui {{cmd}} fuori dai worktree.\",\"undo_to_name\":\"Torna a {{name}}\",\"up_to_date_with_main\":\"aggiornato rispetto a main\",\"verifying\":\"Verifica in corso\",\"waiting_for_the_new_gateway_process_the_page_rel\":\"La pagina si ricarica al suo ritorno.\",\"worktrees_created_under_a_previous_repository_na\":\"Creato con un vecchio nome di repo\",\"add_host\":\"Aggiungi host\",\"add_host_failed\":\"Impossibile aggiungere l’host\",\"api_key\":\"Chiave API\",\"api_key_removed\":\"Chiave API rimossa\",\"api_key_saved\":\"È salvata una chiave.\",\"aws_profile\":\"Profilo AWS\",\"branches\":\"Branch\",\"host_kind\":\"Tipo di host\",\"host_online\":\"Online\",\"host_starting\":\"Avvio in corso\",\"hosts\":\"Host\",\"hosts_unavailable\":\"Impossibile leggere gli host\",\"no_aws_profiles\":\"Nessun profilo AWS registrato\",\"no_branch_matches\":\"Nessun risultato\",\"no_output_yet\":\"(ancora nessun output)\",\"no_pod_running\":\"Nessun pod in esecuzione.\",\"pod_sign_in\":\"Accesso dei pod\",\"pods_on_host\":\"Pod su {{host}}\",\"pods_on_this_computer\":\"Pod su questo computer\",\"pr_state_draft\":\"bozza\",\"region\":\"Regione\",\"remove_host_desc\":\"Cancella la macchina e tutto ciò che contiene. Irreversibile.\",\"remove_host_failed\":\"Impossibile rimuovere l’host\",\"remove_host_name\":\"Rimuovi l’host {{name}}\",\"remove_key\":\"Rimuovi la chiave\",\"replace_key\":\"Sostituisci la chiave\",\"save\":\"Salva\",\"set_up\":\"Configura\",\"sign_in_api_key\":\"Chiave API Kiro\",\"sign_in_failed\":\"Impossibile salvare l’accesso dei pod\",\"sign_in_help\":\"Kiro Crew conserva la chiave; non viene più mostrata.\",\"sign_in_host\":\"Accesso di questo computer\",\"sign_in_saved\":\"Accesso dei pod salvato\",\"sign_in_unavailable\":\"Impossibile leggere l’accesso dei pod\",\"size\":\"Dimensione\",\"stage_merged\":\"Unito\",\"stage_not_built\":\"Non compilato\",\"stage_ready\":\"Pronto\",\"stage_ready_hint\":\"Compilato: avvia un pod\",\"stage_running\":\"In esecuzione\",\"stage_unhealthy\":\"Con errori\",\"start_pod\":\"Avvia un pod\",\"this_computer\":\"Questo computer\",\"host_pods_one\":\"{{n}} pod\",\"host_pods_many\":\"{{n}} di pod\",\"host_pods_other\":\"{{n}} pod\",\"sync_timed_out\":\"Scaduto dopo 30 min\",\"prune_not_processed\":\"Non elaborato\",\"logs_empty\":\"(vuoto)\",\"notes\":\"Note\",\"pr_number_state\":\"#{{number}} {{state}}\",\"notes_count_one\":\"{{n}} nota\",\"notes_count_many\":\"{{n}} di note\",\"notes_count_other\":\"{{n}} note\",\"host_cancelled\":\"Annullato\",\"host_failed\":\"Non riuscito\",\"host_label\":\"Nome (facoltativo)\",\"host_launch_started\":\"Avvio iniziato (~10 min)\",\"host_limit_reached\":\"Limite di host raggiunto. Rimuovine uno.\",\"host_needs_sign_in\":\"In attesa del tuo accesso\",\"host_removed_when\":\"rimosso {{when}}\",\"host_removing\":\"Rimozione di {{name}}\",\"host_stopped\":\"Fermato\",\"hosts_need_newer\":\"Gli host richiedono un Kiro Crew più recente\",\"hosts_not_approved\":\"Approva il nuovo accesso di Dev Fleet in App.\",\"lifetime_hours\":\"Durata (ore)\",\"profile_registered\":\"Profilo {{name}} registrato\",\"profiles_cannot_list\":\"Serve AWS CLI v2 per i profili\",\"profiles_unavailable\":\"Impossibile leggere i profili AWS\",\"region_placeholder\":\"La regione del profilo\",\"register_profile_failed\":\"Impossibile registrare il profilo\",\"remove_host\":\"Elimina macchina\",\"sign_in_needs_newer\":\"Serve un Kiro Crew più recente\",\"sign_in_not_approved\":\"Approva il nuovo accesso di Dev Fleet in App.\",\"step_connect\":\"Connessione\",\"step_preflight\":\"Verifica\",\"step_provision\":\"Provisioning\",\"step_signin\":\"Accesso\",\"host_up_unsigned\":\"Attivo, senza accesso\",\"host_sign_in_with_key\":\"Accedi con chiave API\",\"pod_open_forward\":\"{{name}} aperto su {{host}} (link 2 h)\",\"pod_starting_on_host\":\"Avvio di {{name}} su {{host}} ({{commit}})\",\"pod_dirty_not_shipped\":\"Modifiche non salvate di {{name}} non inviate\",\"remote_phase\":\"Su {{host}}: {{phase}}\",\"remote_failed\":\"Il pod non è partito.\",\"host_removing_state\":\"In rimozione\",\"host_removal_failed\":\"Rimozione non riuscita\",\"host_removal_retry\":\"tentativi: {{n}}\",\"host_pods_of_max\":\"{{n}} di {{max}} pod\",\"host_pod_limit\":\"Host pieno ({{n}} di {{max}} pod)\",\"remote_link_open\":\"Link aperto, si chiude {{when}}\",\"close_link\":\"Chiudi link\",\"link_closed\":\"Link a {{name}} chiuso\",\"host_not_ready_note\":\"{{host}} non è ancora online.\",\"pods_limits_not_enforced\":\"Nessun limite per i pod\",\"pods_unreadable\":\"Pod non leggibili: {{reason}}\",\"host_pods_unknown\":\"pod sconosciuti\",\"machine_name\":\"Nome della macchina\",\"machine_name_after\":\"Nome della macchina, dopo {{prefix}}\",\"machine_name_rule\":\"Dopo {{prefix}}, fino a {{max}} caratteri\",\"machine_name_none_fits\":\"Nessun nome va bene per questa corsia\",\"host_failed_note\":\"{{host}} non riuscito. Rimuovilo nella barra.\",\"pod_process_died\":\"Processo terminato\",\"pod_process_died_hint\":\"Crash o terminato. Avvia pod lo riavvia.\",\"host_code_help\":\"Inserisci questo codice nella pagina di accesso.\",\"host_code_open\":\"Apri la pagina di accesso\",\"host_code_new\":\"Mostra un nuovo codice\",\"host_code_signed_in\":\"Già connesso.\",\"host_code_not_waiting\":\"Nessun accesso in attesa.\",\"host_code_unreadable\":\"Nessun codice ricevuto.\",\"host_code_settings\":\"Impostazioni Remote Crew\",\"host_sign_in_legend\":\"Accedi a Kiro\",\"host_sign_in_with_code\":\"Accedi con un codice\",\"host_sign_in_skip\":\"Lascia disconnesso\",\"no_aws_profiles_anywhere\":\"Nessun profilo AWS. Esegui prima aws configure.\",\"pod_state_unknown\":\"Stato sconosciuto\",\"pod_state_unknown_hint\":\"Pod non leggibili\",\"sign_in_in_effect\":\"in uso\",\"sign_in_key_works\":\"Funziona\",\"sign_in_key_missing\":\"Nessuna chiave\",\"sign_in_host_works\":\"Funziona\",\"sign_in_host_needs\":\"Servono accesso e anteprima\",\"new_pod_from_source\":\"Nuovo pod da un'origine\",\"source_help\":\"Si avvia su {{host}}.\",\"source_search\":\"Branch, #PR o commit\",\"source_choose\":\"Origine\",\"source_use_typed\":\"Usa {{text}}\",\"source_group_channels\":\"Canali\",\"source_group_insider\":\"Versioni Insider\",\"source_group_stable\":\"Versioni stabili\",\"source_group_lts\":\"Versioni LTS\",\"source_group_configured\":\"Canali configurati\",\"source_group_prs\":\"Pull request aperte\",\"source_group_branches\":\"Branch\",\"source_main_sub\":\"commit più recente, {{commit}}\",\"source_nightly_sub\":\"main a {{commit}}, compilato {{built}}\",\"source_newest\":\"più recente: {{version}}\",\"source_channel_pinned\":\"{{label}}: commit fissato\",\"source_channel_empty\":\"nessuna versione elencata\",\"source_channel_skipped\":\"Canale saltato: {{reason}}\",\"source_owner_only_remote\":\"Solo proprietario (remoto {{remote}})\",\"source_pr_by\":\"di {{author}}\",\"source_fork\":\"Fork\",\"source_fork_confirm\":\"Il fork #{{number}} di {{author}} ({{commit}}) gira come te. Avvia comunque.\",\"source_fork_no_head\":\"Impossibile leggere il commit di testa di #{{number}}: non può partire.\",\"source_more_rows\":\"Altri {{n}}: scrivi per filtrare\",\"source_older\":\"Precedenti: scrivi una versione, es. stable:0.9.0\",\"source_no_gh\":\"Accedi a gh per vedere le PR\",\"source_reset_needed\":\"Un pod Windows non può riavviarsi. L'aggiornamento ne elimina i dati.\",\"source_reset_go\":\"Elimina i dati e riavvia\",\"source_list_failed\":\"Impossibile elencare le fonti\",\"source_stop_after\":\"Fermati dopo\",\"source_stop_worktree\":\"Solo worktree\",\"source_stop_build\":\"Compila, non avviare\",\"source_stop_start\":\"Compila e avvia\",\"source_remote_builds\":\"{{host}} lo compila\",\"source_existing\":\"Aggiorna {{name}}, solo fast-forward\",\"source_build_note\":\"Non è la build pubblicata\",\"source_start\":\"Compila e avvia\",\"source_build\":\"Compila\",\"source_make_worktree\":\"Crea il worktree\",\"source_update_rebuild\":\"Aggiorna e ricompila\",\"source_start_failed\":\"Avvio non riuscito\",\"source_steps\":\"Passaggi\",\"source_job_head\":\"{{source}} su {{host}}\",\"source_step_resolve\":\"Trova il commit\",\"source_step_fetch\":\"Recuperalo\",\"source_step_worktree\":\"Worktree\",\"source_step_build\":\"Compila\",\"source_step_start\":\"Avvia il pod\",\"source_state_pending\":\"in attesa\",\"source_state_active\":\"in corso\",\"source_state_done\":\"completato\",\"source_state_skipped\":\"saltato\",\"source_state_failed\":\"non riuscito\",\"source_done_up\":\"Il pod {{name}} è attivo.\",\"source_done_stopped\":\"{{name}} pronto, non avviato\",\"source_ended_ok\":\"{{name}} è pronto\",\"source_moved\":\"{{name}} spostato: {{at}} → {{now}}\",\"source_pull_rebuild\":\"Pull e ricompila\",\"sign_in_host_login\":\"L'accesso a Kiro Crew di questo computer\",\"sign_in_reason_locked\":\"Bloccato da questa build\",\"sign_in_reason_not_signed_in\":\"Accedi su questo computer\",\"sign_in_reason_no_lend\":\"Approva in App\",\"sign_in_reason_not_allowed\":\"Salva per attivare\",\"sign_in_reason_unknown\":\"Non funziona\",\"host_code_lapsed\":\"Codice scaduto\",\"host_code_left\":\"ancora {{n}} s\",\"host_code_ran_out\":\"Codice scaduto\",\"host_pod_key_sent\":\"chiave del pod inviata\",\"host_pods_signed_in_too\":\"Anche i suoi pod connessi\",\"host_pods_not_signed_in\":\"I suoi pod non connessi\",\"pod_problem_locked\":\"Disconnesso: bloccato da questa build\",\"pod_problem_not_allowed\":\"Disconnesso: scegli un accesso per i pod\",\"pod_problem_no_lend_grant\":\"Disconnesso: approva in App\",\"pod_problem_no_host_gateway\":\"Disconnesso: riavvia quando Kiro Crew gira\",\"pod_problem_host_not_signed_in\":\"Disconnesso: accedi su questo computer\",\"sign_in_not_set_up\":\"Non configurato\",\"sign_in_old_host_on\":\"Non configurato: solo con l'anteprima attiva.\",\"sign_in_old_host_off\":\"Non configurato: i nuovi pod partono disconnessi.\",\"sign_in_open_apps\":\"Apri Dev Fleet in App\",\"sign_in_recheck\":\"Controlla di nuovo\",\"host_elapsed_min\":\"{{n}} min\",\"host_state_step\":\"{{state}}: {{step}}, {{elapsed}}\",\"host_state_step_only\":\"{{state}}: {{step}}\",\"reason_details\":\"Dettagli\",\"remote_row_clean\":\"nulla è rimasto indietro\",\"remote_row_commit\":\"inviato {{commit}}\",\"remote_row_dirty\":\"modifiche non salvate non inviate\",\"remote_row_phase\":\"fase: {{phase}}\",\"remote_stuck_job\":\"{{phase}} da {{n}} min; job dell'host fermo.\",\"remote_stuck_phase\":\"{{phase}} da {{n}} min, invariato.\",\"remote_stuck_title\":\"Il pod potrebbe essere bloccato\",\"pods_limits_tip\":\"Niente systemd qui: limiti di memoria, CPU e task disattivati, e un pod andato in crash resta fermo.\",\"source_build_tip\":\"Riporta la versione successiva e una build da sorgente, e usa il motore di questo computer.\",\"host_removing_for\":\"In rimozione, {{n}} s\",\"remote_job_gone\":\"Job dell'host terminato.\",\"remote_phase_timed_out\":\"Passo troppo lungo.\",\"remote_job_stopped\":\"Job dell'host fermato.\",\"already_running\":\"Già in esecuzione\",\"already_stopped\":\"Già fermo\",\"recorded_for_next_boot\":\"Lasciato in esecuzione; vale al prossimo avvio\",\"already_gone\":\"Già rimosso\",\"provision_elsewhere\":\"In build altrove\",\"live_changed_elsewhere\":\"Cambiato altrove\",\"add_host_billed\":\"Macchina a pagamento nel tuo account\",\"host_count_of_max\":\"{{live}} di {{max}}\",\"removed_after_h\":\"rimossa dopo {{hours}} h\",\"hours_short\":\"{{n}} h\",\"host_options\":\"Opzioni\",\"profile_new\":\"nuovo\",\"pod_reading\":\"Lettura\",\"pod_sign_in_host\":\"Accesso dell'host\",\"pod_sign_in_api_key\":\"Chiave API\",\"pod_sign_in_host_login\":\"Questo computer\",\"pod_sign_in_none\":\"Disconnesso\",\"host_nothing_created\":\"Niente creato\",\"host_forget\":\"Dimentica\",\"host_forget_at\":\"Dimentica {{when}}\",\"host_may_remain\":\"Questi possono ancora costare.\",\"host_not_forgotten\":\"Non dimenticato\",\"host_removal_next\":\"prossimo {{when}}\",\"checkout_set_label\":\"Scegli il checkout\",\"host_removing_note\":\"{{host}} è in rimozione.\",\"host_removal_failed_note\":\"Rimozione di {{host}} fallita. Kiro Crew riprova.\",\"pod_host_removing\":\"Host in rimozione\",\"remote_sent\":\"Inviati {{size}}, {{s}} s\",\"remote_sent_thin\":\"pacchetto sottile\",\"remote_sent_whole\":\"pacchetto intero\",\"remote_sent_nothing\":\"Già sull'host\",\"remote_sent_public\":\"Da main pubblico\",\"remote_pack_whole\":\"Inviato intero: oggetti mancanti qui.\",\"change\":\"Cambia\",\"checkout_path\":\"Percorso\",\"checkout_env_override\":\"KIROCREW_DEVFLEET_REPO ha la precedenza.\",\"checkout_own_risk\":\"Esegue Kiro Crew: Pull+Build lo ricostruisce.\",\"fetch_bases_offer\":\"Scarica e invia meno la prossima volta\",\"fetch_bases_what\":\"{{n}} versioni, ~{{mib}} MiB\",\"fetch_bases_on\":\"Scarica prima: sì\",\"turn_off\":\"Disattiva\",\"nothing_sent\":\"Niente inviato\",\"sent_size\":\"{{size}} inviati\",\"rebuilding\":\"Ricostruzione\",\"new_machine\":\"Nuova macchina\",\"existing_machine\":\"Macchina esistente\",\"ssh_destination\":\"Destinazione SSH\",\"ssh_destination_placeholder\":\"alias o user@host\",\"ssh_port\":\"Porta\",\"can_run_pods\":\"Può eseguire pod\",\"cannot_run_pods\":\"Non può eseguire pod\",\"run_in_terminal\":\"Esegui nel tuo terminale\",\"copy\":\"Copia\",\"key_not_checked_details\":\"La tua configurazione ssh non controlla la chiave di questo host.\",\"not_ready\":\"Non pronto\",\"detach_host_name\":\"Scollega {{name}}\",\"detach_keeps\":\"Scollegare tiene la macchina e i file.\",\"also_delete_pods_folder\":\"Elimina anche la cartella dei pod\",\"detach\":\"Scollega\",\"host_detached\":\"{{name}} scollegato\",\"host_other_app\":\"Collegato per un’altra app\",\"attach_user_tip\":\"In attesa dell'utente SSH\",\"pod_sign_in_differs_tip\":\"I pod sono impostati su {{mode}}\",\"key_remove_pending\":\"Rimozione chiave in sospeso\",\"key_acknowledge\":\"Consenti di ricevere la chiave\",\"owner_must_read\":\"Il proprietario della macchina deve confermarlo:\",\"provider\":\"Provider\",\"billed_for\":\"Fatturato: {{what}}\",\"size_vcpu\":\"{{n}} vCPU\",\"size_gb\":\"{{n}} GB\",\"inferred_not_fetched\":\"Nulla viene scaricato o modificato finché non lo scegli.\",\"not_fetched\":\"non scaricato\",\"host_attached\":\"Macchina collegata\",\"host_attached_no_pods\":\"Macchina collegata, ma non può ancora eseguire pod\",\"detach_stops_pods_one\":\"Il suo pod lì viene fermato.\",\"detach_stops_pods_other\":\"I suoi {{count}} pod lì vengono fermati.\",\"host_failed_still_bills\":\"La macchina è ancora accesa e costa finché non la rimuovi\",\"host_not_listed\":\"Questo host ora non è nell'elenco.\",\"detach_stops_pods_many\":\"I suoi {{count}} pod lì vengono fermati.\"},\"coreNotices\":{\"attach_notice\":\"Un pod lì gira come {{user}} e può leggere e modificare i file di quell'utente.\",\"attach_key_notice\":\"Un pod lì gira come {{user}}, può leggere e modificare i file di quell'utente e riceve la chiave API Kiro dei pod.\"}}")
	},
	ja: {
		api: { "client": {
			"proxy_challenge_reload": "アクセスプロキシが拒否しました。タブを再読み込みしてください。",
			"server_temporarily_unavailable_http_status": "サーバー利用不可（HTTP {{status}}）"
		} },
		apps: {
			"backend": {
				"restart_exhausted_message_other": "再起動に {{count}} 回失敗。{{app}} をオフにしてオンに。",
				"restart_exhausted_title": "{{app}} の再起動が繰り返し失敗しています"
			},
			"devFleet": { "manifest": {
				"display_name": "Dev Fleet",
				"page_label": "Dev Fleet"
			} }
		},
		pages: /* @__PURE__ */ JSON.parse("{\"devFleetPage\":{\"applies_the_last_pull_build_the_dashboard_will_b\":\"最後のプル+ビルドを適用。ページは再接続します。\",\"backend_unavailable\":\"バックエンド利用不可\",\"branch\":\"ブランチ:\",\"build_finished_restarting_gateway\":\"ビルド完了。再起動中…\",\"build_pending\":\"ビルド保留中\",\"build_pending_restart_gateway_to_apply_kirocrew\":\"ゲートウェイを再起動して適用\",\"building\":\"ビルド中…\",\"built_but_pods_cannot_run_on_this_host_preview_i\":\"ビルド済み。ここではポッド不可\",\"cancel\":\"キャンセル\",\"cancel_staged_cutover\":\"準備済みの切り替えをキャンセル\",\"cancel_staged_cutover_2\":\"準備済みの切り替えをキャンセルしますか？\",\"cannot_remove_the_main_worktree\":\"メインワークツリーは削除できません\",\"cannot_resolve_worktree_path_for_name\":\"{{name}} のパスなし\",\"close\":\"閉じる\",\"closed_has_unmerged_commits\":\"クローズ済み、main にないコミット\",\"closed_pr_not_on_main_hint\":\"クローズ済み・未マージ: 削除すると完全に失われます。\",\"collapse\":\"折りたたむ\",\"commits\":\"コミット:\",\"commits_behind_main_2_other\":\"{{count}}コミットメインより遅れています\",\"confirm\":\"確認\",\"conflicts_aborted\":\"競合 — 中止\",\"create_release_worktree\":\"最新の安定版ワークツリー\",\"created_recently\":\"最近作成\",\"current_step\":\"現在のステップ\",\"cutover_staged_run_cmd_to_finish_or_cancel\":\"`{{cmd}}` 後にライブ。メニューで取り消し可\",\"cutover_staged_run_the_restart_command_to_finish\":\"`{{cmd}}` 後にライブ\",\"delete_anyway\":\"とにかく削除\",\"design_docs\":\"デザインドキュメント:\",\"dev_fleet\":\"Dev Fleet\",\"discard_untracked_files\":\"未追跡ファイル {{count}} 件も削除: {{files}}\",\"discovery_error\":\"検出エラー\",\"disk\":\"ディスク:\",\"disk_usage_unavailable\":\"ディスク使用量を取得できません\",\"disk_worktrees\":\"ディスク（ワークツリー）\",\"dismiss\":\"却下\",\"dismiss_sync_status\":\"同期ステータスを却下\",\"empty_worktree_cannot_be_undone\":\"空。元に戻せません。\",\"expand\":\"展開\",\"failed\":\"失敗\",\"failed_to_load_logs\":\"ログの読み込みに失敗しました\",\"fetches_latest_main_and_replays_refused_if_dirty\":\"最新の main に再適用。競合時は中止。\",\"filter_worktrees\":\"ワークツリーをフィルター…\",\"filter_worktrees_2\":\"ワークツリーをフィルター\",\"finished\":\"完了\",\"force_remove\":\"{{name}} を強制削除\",\"force_remove_confirm_desc_other\":\"{{count}} 件のワークツリーの未マージ作業を削除。元に戻せません。\",\"force_remove_confirm_title\":\"ワークツリーを強制削除しますか？\",\"force_remove_warning\":\"削除すると未マージ作業は完全に失われます。\",\"gateway_did_not_come_back_within_60s_reload_the\":\"60 秒でゲートウェイが戻りません。ページを再読み込み。\",\"gateway_restarted_mid_sync_run_lost_check_git_st\":\"同期中にゲートウェイが再起動。プル+ビルドを再実行。\",\"git_status_failed\":\"Gitステータス失敗\",\"has_unmerged_work_removing_deletes_permanently\":\"未マージ作業あり: 削除すると失われます。\",\"hide_legacy_worktrees\":\"旧版ワークツリー {{n}} 件を非表示\",\"hide_logs\":\"ログを非表示\",\"issues\":\"問題:\",\"keep_cutover\":\"切り替えを維持\",\"keeps_name_the_live_target_and_discards_the_stag\":\"「{{name}}」をライブのまま、「{{staged}}」への切り替えを破棄。\",\"keeps_the_live_checkout_the_live_target_and_disc\":\"{{staged}} への切り替えを破棄\",\"keeps_this_checkout_the_live_target_and_discards\":\"「{{staged}}」への切り替えを破棄\",\"kept\":\"保持されました\",\"kept_discard_untracked_hint\":\"一時ファイルだけの行をチェックするとファイルを削除。\",\"kept_force_hint\":\"チェックで強制: 未マージ作業を削除。\",\"legacy_worktrees_hidden_show\":\"旧版ワークツリー {{n}} 件を非表示中 · 表示\",\"live\":\"ライブ\",\"live_checkout_changed_to_name\":\"ライブ: 「{{name}}」\",\"live_state_unknown\":\"ライブ状態を取得できません\",\"live_state_unknown_help\":\"ライブのチェックアウト不明。ライブにする前に確認。\",\"live_unverified\":\"ライブ？\",\"load_pod_logs\":\"ポッドログを読み込む\",\"loading\":\"読み込み中…\",\"log\":\"ログ ▴\",\"log_2\":\"ログ ▾\",\"main\":\"· main\",\"make_live\":\"ライブにする\",\"make_live_failed\":\"ライブ化に失敗しました\",\"make_name_live\":\"「{{name}}」をライブにしますか？\",\"make_live_runs_path\":\"次回起動で {{path}} を実行。\",\"marked_live_but_this_install_cant_confirm_it\":\"パッケージ版: 確認不可\",\"more_actions\":\"その他のアクション\",\"no_candidates_found\":\"候補が見つかりません。\",\"no_checkout_found\":\"{{productName}} のチェックアウトが見つかりません\",\"no_commits_stale\":\"コミットなし、古い\",\"no_venv_ui_build_yet_provision_builds_this_workt\":\"未ビルド: プロビジョニングでビルド\",\"no_worktrees_found\":\"ワークツリーが見つかりません\",\"nothing_selected\":\"何も選択されていません\",\"nothing_to_prune\":\"削減するものはありません\",\"nothing_under_the_worktrees_root_yet\":\"ワークツリーなし\",\"open\":\"開く\",\"orphan_pods_label\":\"孤立した Pod ホーム: {{value}}\",\"parked_on_branch\":\"{{branch}} に留まっています\",\"pending\":\"保留中\",\"pod_cpu\":\"CPU: {{value}}\",\"pod_cpu_usage\":\"Pod の CPU 使用率\",\"pod_home_disk\":\"Pod ホームのディスク: {{value}}\",\"pod_home_size\":\"Pod ホーム: {{value}}\",\"pod_homes_left_on_disk_with_no_live_pod\":\"ポッドのないポッドホーム\",\"pod_memory\":\"メモリ: {{value}}\",\"pod_memory_of_ceiling\":\"メモリ使用量 / 上限\",\"pod_running_on\":\"ポッド：実行中 :\",\"pod_start_failed\":\"ポッド起動失敗\",\"pod_task_chip_other\":\"{{n}} 件のタスク\",\"pod_task_count\":\"ポッドのタスク\",\"pod_tasks\":\"タスク: {{value}}\",\"pod_up_name\":\"ポッド起動：{{name}}\",\"pods_are_unavailable_on_this_host\":\"ここではポッド不可\",\"pr\":\"PR：\",\"pr_closed_but_branch_has_newer_commits\":\"クローズ済み、新しいコミット\",\"pr_closed_but_verification_unavailable_retry\":\"PR クローズ済み、未検証: 再試行\",\"pr_closed_not_on_main\":\"PR はクローズ済み — main に存在しません\",\"pr_closed_uncommitted_changes\":\"PR はクローズ済み — 未コミットの変更あり\",\"pr_merged\":\"PR マージ済み\",\"pr_merged_but_new_commits_pushed_after_merge\":\"マージ後に新しいコミット\",\"pr_merged_but_verification_unavailable_retry\":\"PR マージ済み、未検証: 再試行\",\"pr_merged_safe_to_remove_runs_git_worktree_remov\":\"PR マージ済み: 削除可能。元に戻せません。\",\"pr_merged_uncommitted_changes\":\"PR マージ済み、未コミット変更あり\",\"pr_open_or_unmerged_commits\":\"PR オープン または アンマージコミット\",\"pr_state_closed\":\"クローズ\",\"pr_state_merged\":\"マージ済み\",\"pr_state_open\":\"オープン\",\"protected_worktree\":\"保護: main またはライブ\",\"provision\":\"プロビジョニング\",\"provision_failed\":\"プロビジョニング失敗\",\"provision_failed_exit_code\":\"プロビジョニング失敗（終了コード {{code}}）\",\"provision_failed_status\":\"プロビジョニング失敗（{{status}}）\",\"provision_failed_to_start\":\"プロビジョニング開始失敗\",\"provision_polling_timed_out_check_pod_logs\":\"プロビジョニングがタイムアウト。ポッドログを確認。\",\"provision_timed_out\":\"プロビジョニングタイムアウト\",\"provisioned\":\"プロビジョニング済み\",\"provisioning\":\"プロビジョニング中\",\"prune_complete\":\"削除完了\",\"prune_failed_count_other\":\"{{count}} 件のワークツリーを削除できませんでした\",\"prune_failed_to_start\":\"削除開始失敗\",\"prune_merged\":\"マージ済み削除\",\"prune_preview_failed\":\"削除プレビュー失敗\",\"prune_worktrees\":\"ワークツリーを削除\",\"pruned_worktrees_other\":\"{{count}} 件のワークツリーを削除しました\",\"pruned_worktrees_some_failed_other\":\"{{count}} 件のワークツリーを削除しました（{{failed}} 件失敗）\",\"pruning_worktrees\":\"ワークツリー削除中\",\"pull_build_2\":\"プル+ビルド\",\"pull_build_failed\":\"プル+ビルド失敗\",\"pull_build_failed_exit_code_detail\":\"プル+ビルド失敗（終了コード {{code}}）：{{detail}}\",\"pull_build_failed_to_start\":\"プル+ビルド開始失敗\",\"pull_build_main\":\"main をプル + ビルド\",\"pulls_main_and_rebuilds_6_min_does_not_restart\":\"main をプルして再ビルド（約 6 分）。再起動なし。\",\"pulls_main_rebuilds_then_restarts_keep_page_open\":\"main をプル、再ビルド（約 6 分）後に再起動。\",\"purpose\":\"目的：\",\"qa_pod_is_running_but_failing_its_health_check\":\"実行中、ヘルスチェック失敗\",\"qa_pod_is_running_click_open_to_use_it\":\"実行中: 「開く」で使用\",\"qa_video\":\"QA + ビデオ\",\"rebase\":\"リベース\",\"rebase_conflicts\":\"リベース競合\",\"rebase_failed\":\"リベース失敗\",\"rebase_name\":\"「{{name}}」をリベースしますか？\",\"rebase_onto_main\":\"ベースブランチにリベース\",\"rebased_head\":\"リベース済み（HEAD {{head}}）\",\"refresh\":\"更新\",\"refresh_fleet\":\"フリートを更新\",\"remove\":\"削除\",\"remove_closed_pr\":\"削除（クローズ済み PR）\",\"remove_name\":\"「{{name}}」を削除しますか？\",\"remove_selected\":\"選択項目を削除\",\"removed\":\"削除済み\",\"removed_name\":\"{{name}} を削除しました\",\"removes_worktrees_and_stops_pods_cannot_be_undon\":\"ワークツリーを削除してポッドを停止します。元に戻せません。\",\"removing\":\"削除中\",\"repoint_the_live_gateway_at_this_worktree_restar\":\"ライブゲートウェイをここから実行（再起動）\",\"repoint_the_live_gateway_back_at_main_restarts_t\":\"ライブゲートウェイを main から実行（再起動）\",\"restart\":\"再起動\",\"restart_failed\":\"再起動失敗\",\"restart_waits_for_removal\":\"削除の実行中です。終わってから再試行。\",\"restart_gateway\":\"ゲートウェイを再起動\",\"restart_gateway_2\":\"ゲートウェイを再起動しますか？\",\"restart_gateway_to_apply_the_new_build\":\"再起動で適用\",\"restart_pending\":\"再起動待ち\",\"restart_pod\":\"ポッドを再起動\",\"restarted_name\":\"{{name}} を再起動しました\",\"restarting_completes_the_pending_cutover_boots\":\"現在のチェックアウトでなく「{{staged}}」で再起動。\",\"restarting_reconnecting\":\"再起動中 — 再接続中…\",\"rows_count_other\":\"{{n}} 行\",\"rows_filtered_count_other\":\"{{shown}} / {{n}} 行\",\"scanning_merged\":\"マージ済みをスキャン中…\",\"select\":\"{{name}} を選択\",\"sort_behind\":\"ソート：遅延\",\"sort_name\":\"ソート：名前\",\"sort_recent\":\"ソート：最近\",\"sort_status\":\"ソート：ステータス\",\"sort_worktrees\":\"ワークツリーをソート\",\"stages_name_as_the_live_target_to_finish_the_undo\":\"`{{cmd}}` 実行後に「{{name}}」を使用。\",\"stages_the_code_behind_the_live_dashboard_manual\":\"`{{cmd}}` 実行後にライブ。ビルド済みワークツリーが必要。\",\"start\":\"開始\",\"starting\":\"起動中…\",\"starting_pod_for_name_can_take_1_min\":\"{{name}} を起動中…（約 1 分）\",\"stop_pod\":\"ポッドを停止\",\"stopped_name\":\"{{name}} を停止しました\",\"stopping_pod\":\"ポッド停止中\",\"swaps_the_code_behind_the_live_dashboard_to_this\":\"このワークツリーでゲートウェイを再起動。ビルドが必要。\",\"switches_the_live_dashboard_back_to_name_and_restarts\":\"「{{name}}」でゲートウェイを再起動。\",\"sync_progress\":\"同期進捗\",\"synced\":\"同期済み\",\"synced_restart_gateway_to_apply_the_new_build\":\"同期済み。再起動で適用。\",\"syncing\":\"同期中\",\"the_live_gateway_on_this_port_runs_from_this_che\":\"ライブゲートウェイはここから実行\",\"the_primary_checkout_is_on_branch_not_base\":\"{{base}} でなく {{branch}}: プル+ビルド不可\",\"the_primary_checkout_this_fleet_is_discovered_fr\":\"メインのチェックアウト\",\"tickets\":\"チケット：\",\"toggle_log\":\"ログを切り替え\",\"toggle_provision_log\":\"プロビジョニングログを切り替え\",\"token_mint_failed\":\"トークンミント失敗\",\"total_disk_used_by_running_pod_homes\":\"ポッドホームのディスク使用量\",\"uncommitted_changes\":\"未コミット変更\",\"undo_make_live_failed\":\"ダッシュボードを元に戻せませんでした\",\"restore_installed_build\":\"インストール済みビルドに戻す\",\"live_target_pinned_notice\":\"ダッシュボードはインストール版ではなくワークツリーで動作中です。\",\"restore_installed_build_confirm_restart\":\"インストール版で再起動します。ワークツリーは残ります。\",\"restore_installed_build_confirm_clear\":\"「ライブにする」は準備のみで未適用のため、再起動しません。\",\"restore_installed_build_confirm_manual\":\"完了するには、ワークツリーの外の端末で {{cmd}} を実行します。\",\"restore_installed_build_failed\":\"インストール版に戻せませんでした\",\"restore_installed_build_stop_worktree\":\"ワークツリーの使用をやめる\",\"restore_installed_restart_pending\":\"まだワークツリーで動作中です。ワークツリーの外で {{cmd}} を実行すると完了します。\",\"undo_to_name\":\"「{{name}}」に戻す\",\"up_to_date_with_main\":\"main と同期\",\"verifying\":\"検証中\",\"waiting_for_the_new_gateway_process_the_page_rel\":\"戻るとページが再読み込みされます。\",\"worktrees_created_under_a_previous_repository_na\":\"旧リポジトリ名で作成\",\"add_host\":\"ホストを追加\",\"add_host_failed\":\"ホストを追加できませんでした\",\"api_key\":\"API キー\",\"api_key_removed\":\"API キーを削除しました\",\"api_key_saved\":\"キーは保存済みです。\",\"aws_profile\":\"AWS プロファイル\",\"branches\":\"ブランチ\",\"host_kind\":\"ホストの種類\",\"host_online\":\"オンライン\",\"host_starting\":\"起動中\",\"hosts\":\"ホスト\",\"hosts_unavailable\":\"ホストを読み込めませんでした\",\"no_aws_profiles\":\"AWS プロファイル未登録\",\"no_branch_matches\":\"一致なし\",\"no_output_yet\":\"（まだ出力はありません）\",\"no_pod_running\":\"実行中のポッドはありません。\",\"pod_sign_in\":\"ポッドのサインイン\",\"pods_on_host\":\"{{host}} のポッド\",\"pods_on_this_computer\":\"このコンピューターのポッド\",\"pr_state_draft\":\"ドラフト\",\"region\":\"リージョン\",\"remove_host_desc\":\"マシンと中身をすべて削除します。元に戻せません。\",\"remove_host_failed\":\"ホストを削除できませんでした\",\"remove_host_name\":\"ホスト {{name}} を削除\",\"remove_key\":\"キーを削除\",\"replace_key\":\"キーを置き換え\",\"save\":\"保存\",\"set_up\":\"設定\",\"sign_in_api_key\":\"Kiro API キー\",\"sign_in_failed\":\"ポッドのサインインを保存できませんでした\",\"sign_in_help\":\"キーは Kiro Crew が保持し、再表示されません。\",\"sign_in_host\":\"このコンピューターのサインイン\",\"sign_in_saved\":\"ポッドのサインインを保存しました\",\"sign_in_unavailable\":\"ポッドのサインインを読み込めませんでした\",\"size\":\"サイズ\",\"stage_merged\":\"マージ済み\",\"stage_not_built\":\"未ビルド\",\"stage_ready\":\"準備完了\",\"stage_ready_hint\":\"ビルド済み: ポッドを起動\",\"stage_running\":\"実行中\",\"stage_unhealthy\":\"異常\",\"start_pod\":\"ポッドを起動\",\"this_computer\":\"このコンピューター\",\"host_pods_other\":\"{{n}} ポッド\",\"sync_timed_out\":\"30 分でタイムアウト\",\"prune_not_processed\":\"未処理\",\"logs_empty\":\"（空）\",\"notes\":\"お知らせ\",\"pr_number_state\":\"#{{number}} {{state}}\",\"notes_count_other\":\"お知らせ {{n}} 件\",\"host_cancelled\":\"キャンセル済み\",\"host_failed\":\"失敗\",\"host_label\":\"名前 (任意)\",\"host_launch_started\":\"起動開始（約 10 分）\",\"host_limit_reached\":\"ホスト上限です。先に 1 台削除。\",\"host_needs_sign_in\":\"サインイン待ち\",\"host_removed_when\":\"{{when}}に削除\",\"host_removing\":\"{{name}} を削除中\",\"host_stopped\":\"停止\",\"hosts_need_newer\":\"ホストには新しい Kiro Crew が必要\",\"hosts_not_approved\":\"アプリで Dev Fleet の新しいアクセスを承認。\",\"lifetime_hours\":\"有効期間 (時間)\",\"profile_registered\":\"プロファイル {{name}} を登録しました\",\"profiles_cannot_list\":\"プロファイル一覧には AWS CLI v2 が必要\",\"profiles_unavailable\":\"AWS プロファイルを読み取れませんでした\",\"region_placeholder\":\"プロファイルのリージョン\",\"register_profile_failed\":\"プロファイルを登録できませんでした\",\"remove_host\":\"マシンを削除\",\"sign_in_needs_newer\":\"新しい Kiro Crew が必要\",\"sign_in_not_approved\":\"アプリで Dev Fleet の新しいアクセスを承認。\",\"step_connect\":\"接続中\",\"step_preflight\":\"確認中\",\"step_provision\":\"プロビジョニング中\",\"step_signin\":\"サインイン中\",\"host_up_unsigned\":\"起動済み、未サインイン\",\"host_sign_in_with_key\":\"API キーでサインイン\",\"pod_open_forward\":\"{{host}} の {{name}} を開きました（2 時間のリンク）\",\"pod_starting_on_host\":\"{{host}} で {{name}} を起動中（{{commit}}）\",\"pod_dirty_not_shipped\":\"{{name}} の未コミット変更は送信されていません\",\"remote_phase\":\"{{host}}: {{phase}}\",\"remote_failed\":\"ポッドは起動しませんでした。\",\"host_removing_state\":\"削除中\",\"host_removal_failed\":\"削除に失敗\",\"host_removal_retry\":\"試行: {{n}}\",\"host_pods_of_max\":\"{{n}} / {{max}} Pod\",\"host_pod_limit\":\"ホスト満杯（{{n}} / {{max}} ポッド）\",\"remote_link_open\":\"リンクを開いています。{{when}}に閉じます\",\"close_link\":\"リンクを閉じる\",\"link_closed\":\"{{name}} へのリンクを閉じました\",\"host_not_ready_note\":\"{{host}} はまだオンラインではありません。\",\"pods_limits_not_enforced\":\"ポッド制限なし\",\"pods_unreadable\":\"ポッドを読み取れません: {{reason}}\",\"host_pods_unknown\":\"ポッド数不明\",\"machine_name\":\"マシン名\",\"machine_name_after\":\"{{prefix}} の後に続くマシン名\",\"machine_name_rule\":\"{{prefix}} の後に最大 {{max}} 文字\",\"machine_name_none_fits\":\"このレーンに合う名前なし\",\"host_failed_note\":\"{{host}} は失敗。レールで削除してください。\",\"pod_process_died\":\"プロセス停止\",\"pod_process_died_hint\":\"クラッシュまたは kill。「ポッドを起動」で再起動。\",\"host_code_help\":\"サインインページでこのコードを入力。\",\"host_code_open\":\"サインインページを開く\",\"host_code_new\":\"新しいコードを表示\",\"host_code_signed_in\":\"サインイン済み。\",\"host_code_not_waiting\":\"保留中のサインインなし。\",\"host_code_unreadable\":\"コードが返されませんでした。\",\"host_code_settings\":\"Remote Crew 設定\",\"host_sign_in_legend\":\"Kiro にサインイン\",\"host_sign_in_with_code\":\"コードでサインイン\",\"host_sign_in_skip\":\"サインインしない\",\"no_aws_profiles_anywhere\":\"AWS プロファイルなし。先に aws configure を実行。\",\"pod_state_unknown\":\"状態不明\",\"pod_state_unknown_hint\":\"ポッドを読み取れません\",\"sign_in_in_effect\":\"使用中\",\"sign_in_key_works\":\"使用可能\",\"sign_in_key_missing\":\"キー未保存\",\"sign_in_host_works\":\"使用可能\",\"sign_in_host_needs\":\"サインインとプレビューが必要\",\"new_pod_from_source\":\"ソースから新しいポッド\",\"source_help\":\"{{host}} で起動します。\",\"source_search\":\"ブランチ、#PR、コミット\",\"source_choose\":\"ソース\",\"source_use_typed\":\"{{text}} を使用\",\"source_group_channels\":\"チャネル\",\"source_group_insider\":\"Insider バージョン\",\"source_group_stable\":\"安定版\",\"source_group_lts\":\"LTS バージョン\",\"source_group_configured\":\"設定済みのチャネル\",\"source_group_prs\":\"オープンなプルリクエスト\",\"source_group_branches\":\"ブランチ\",\"source_main_sub\":\"最新のコミット、{{commit}}\",\"source_nightly_sub\":\"main の {{commit}}、ビルド {{built}}\",\"source_newest\":\"最新: {{version}}\",\"source_channel_pinned\":\"{{label}}: 固定コミット\",\"source_channel_empty\":\"バージョンなし\",\"source_channel_skipped\":\"チャネルをスキップ: {{reason}}\",\"source_owner_only_remote\":\"所有者のみ（リモート {{remote}}）\",\"source_pr_by\":\"作成者: {{author}}\",\"source_fork\":\"フォーク\",\"source_fork_confirm\":\"{{author}} のフォーク #{{number}}（{{commit}}）はここであなたとして実行。それでも起動。\",\"source_fork_no_head\":\"#{{number}} の先頭コミットを読めないため、起動できません。\",\"source_more_rows\":\"ほか {{n}} 件: 入力で絞り込み\",\"source_older\":\"古い版: stable:0.9.0 のように入力\",\"source_no_gh\":\"プルリクエスト一覧には gh へのサインインが必要\",\"source_reset_needed\":\"Windows のポッドは再起動できません。更新するとデータは削除されます。\",\"source_reset_go\":\"データを削除して再起動\",\"source_list_failed\":\"ソースを一覧表示できません\",\"source_stop_after\":\"停止するタイミング\",\"source_stop_worktree\":\"ワークツリーのみ\",\"source_stop_build\":\"ビルドのみ（起動しない）\",\"source_stop_start\":\"ビルドして起動\",\"source_remote_builds\":\"{{host}} がビルド\",\"source_existing\":\"{{name}} を fast-forward のみで更新\",\"source_build_note\":\"配布ビルドではありません\",\"source_start\":\"ビルドして起動\",\"source_build\":\"ビルド\",\"source_make_worktree\":\"ワークツリーを作成\",\"source_update_rebuild\":\"更新して再ビルド\",\"source_start_failed\":\"起動できません\",\"source_steps\":\"ステップ\",\"source_job_head\":\"{{host}} 上の {{source}}\",\"source_step_resolve\":\"コミットを特定\",\"source_step_fetch\":\"フェッチ\",\"source_step_worktree\":\"ワークツリー\",\"source_step_build\":\"ビルド\",\"source_step_start\":\"ポッドを起動\",\"source_state_pending\":\"待機中\",\"source_state_active\":\"実行中\",\"source_state_done\":\"完了\",\"source_state_skipped\":\"スキップ\",\"source_state_failed\":\"失敗\",\"source_done_up\":\"ポッド {{name}} が起動しました。\",\"source_done_stopped\":\"{{name}} 準備完了、未起動\",\"source_ended_ok\":\"{{name}} の準備ができました\",\"source_moved\":\"{{name}} が移動: {{at}} → {{now}}\",\"source_pull_rebuild\":\"プルして再ビルド\",\"sign_in_host_login\":\"このコンピューターの Kiro Crew サインイン\",\"sign_in_reason_locked\":\"このビルドでロック\",\"sign_in_reason_not_signed_in\":\"このコンピューターでサインイン\",\"sign_in_reason_no_lend\":\"アプリで承認\",\"sign_in_reason_not_allowed\":\"保存でオン\",\"sign_in_reason_unknown\":\"使用不可\",\"host_code_lapsed\":\"コード期限切れ\",\"host_code_left\":\"残り {{n}} 秒\",\"host_code_ran_out\":\"コード期限切れ\",\"host_pod_key_sent\":\"ポッドキー送信済み\",\"host_pods_signed_in_too\":\"このホストのポッドもサインイン\",\"host_pods_not_signed_in\":\"このホストのポッドは未サインイン\",\"pod_problem_locked\":\"サインアウト: このビルドでロック\",\"pod_problem_not_allowed\":\"サインアウト: ポッドのサインインを選択\",\"pod_problem_no_lend_grant\":\"サインアウト: アプリで承認\",\"pod_problem_no_host_gateway\":\"サインアウト: Kiro Crew 起動後に再起動\",\"pod_problem_host_not_signed_in\":\"サインアウト: このコンピューターでサインイン\",\"sign_in_not_set_up\":\"未設定\",\"sign_in_old_host_on\":\"未設定: プレビューがオンのときのみ動作。\",\"sign_in_old_host_off\":\"未設定: 新しいポッドはサインアウトで起動。\",\"sign_in_open_apps\":\"アプリで Dev Fleet を開く\",\"sign_in_recheck\":\"もう一度確認\",\"host_elapsed_min\":\"{{n}} 分\",\"host_state_step\":\"{{state}}: {{step}}、{{elapsed}}\",\"host_state_step_only\":\"{{state}}: {{step}}\",\"reason_details\":\"詳細\",\"remote_row_clean\":\"取り残された変更はありません\",\"remote_row_commit\":\"送信済み {{commit}}\",\"remote_row_dirty\":\"未コミット変更は未送信\",\"remote_row_phase\":\"フェーズ: {{phase}}\",\"remote_stuck_job\":\"{{phase}} が {{n}} 分。ホストのジョブは停止。\",\"remote_stuck_phase\":\"{{phase}} が {{n}} 分、変化なし。\",\"remote_stuck_title\":\"ポッドが停止している可能性\",\"pods_limits_tip\":\"systemd なし: メモリ、CPU、タスクの制限はなく、クラッシュしたポッドは停止したまま。\",\"source_build_tip\":\"次のバージョンとソースビルドを報告し、このコンピューターのエンジンを使います。\",\"host_removing_for\":\"削除中、{{n}} 秒\",\"remote_job_gone\":\"ホストのジョブが終了。\",\"remote_phase_timed_out\":\"ステップがタイムアウト。\",\"remote_job_stopped\":\"ホストのジョブが停止。\",\"already_running\":\"すでに実行中\",\"already_stopped\":\"すでに停止済み\",\"recorded_for_next_boot\":\"実行中のまま。次回の起動で反映\",\"already_gone\":\"すでに削除済み\",\"provision_elsewhere\":\"別の場所でビルド中\",\"live_changed_elsewhere\":\"別の場所で変更済み\",\"add_host_billed\":\"あなたのアカウントで課金されるマシン\",\"host_count_of_max\":\"{{live}} / {{max}}\",\"removed_after_h\":\"{{hours}} 時間後に削除\",\"hours_short\":\"{{n}} 時間\",\"host_options\":\"オプション\",\"profile_new\":\"新規\",\"pod_reading\":\"読み取り中\",\"pod_sign_in_host\":\"ホストのサインイン\",\"pod_sign_in_api_key\":\"API キー\",\"pod_sign_in_host_login\":\"このコンピューター\",\"pod_sign_in_none\":\"サインアウト\",\"host_nothing_created\":\"何も作成されず\",\"host_forget\":\"忘れる\",\"host_forget_at\":\"{{when}}に忘れる\",\"host_may_remain\":\"まだ料金がかかる可能性があります。\",\"host_not_forgotten\":\"忘れられません\",\"host_removal_next\":\"次回 {{when}}\",\"checkout_set_label\":\"checkout を選ぶ\",\"host_removing_note\":\"{{host}} を削除中。\",\"host_removal_failed_note\":\"{{host}} の削除に失敗。再試行します。\",\"pod_host_removing\":\"ホスト削除中\",\"remote_sent\":\"{{size}} 送信、{{s}} 秒\",\"remote_sent_thin\":\"薄いパック\",\"remote_sent_whole\":\"全体パック\",\"remote_sent_nothing\":\"ホストにあり\",\"remote_sent_public\":\"公開 main から\",\"remote_pack_whole\":\"全体を送信: ここにないオブジェクトあり。\",\"change\":\"変更\",\"checkout_path\":\"パス\",\"checkout_env_override\":\"KIROCREW_DEVFLEET_REPO が優先。\",\"checkout_own_risk\":\"Kiro Crew の実行元: Pull+Build で再構築。\",\"fetch_bases_offer\":\"取得して次回は小さく送信\",\"fetch_bases_what\":\"{{n}} 版、約 {{mib}} MiB\",\"fetch_bases_on\":\"先に取得: オン\",\"turn_off\":\"オフ\",\"nothing_sent\":\"送信なし\",\"sent_size\":\"{{size}} 送信\",\"rebuilding\":\"再ビルド中\",\"new_machine\":\"新しいマシン\",\"existing_machine\":\"既存のマシン\",\"ssh_destination\":\"SSH 接続先\",\"ssh_destination_placeholder\":\"エイリアスまたは user@host\",\"ssh_port\":\"ポート\",\"can_run_pods\":\"Pod を実行可能\",\"cannot_run_pods\":\"Pod を実行不可\",\"run_in_terminal\":\"ターミナルで実行\",\"copy\":\"コピー\",\"key_not_checked_details\":\"ssh 設定がこのホストの鍵を確認しません。\",\"not_ready\":\"未準備\",\"detach_host_name\":\"{{name}} を切り離す\",\"detach_keeps\":\"切り離してもマシンとファイルは残ります。\",\"also_delete_pods_folder\":\"ホストの Pod フォルダも削除\",\"detach\":\"切り離す\",\"host_detached\":\"{{name}} を切り離しました\",\"host_other_app\":\"別のアプリ用に接続済み\",\"attach_user_tip\":\"SSH ユーザーを確認中\",\"pod_sign_in_differs_tip\":\"Pod の設定は {{mode}}\",\"key_remove_pending\":\"キー削除待ち\",\"key_acknowledge\":\"キーの受け取りを許可\",\"owner_must_read\":\"このマシンの所有者が確認する必要があります：\",\"provider\":\"プロバイダー\",\"billed_for\":\"課金: {{what}}\",\"size_vcpu\":\"{{n}} vCPU\",\"size_gb\":\"{{n}} GB\",\"inferred_not_fetched\":\"選ぶまで取得も変更もしません。\",\"not_fetched\":\"未取得\",\"host_attached\":\"マシンを接続しました\",\"host_attached_no_pods\":\"接続しましたが、まだポッドを実行できません\",\"detach_stops_pods_other\":\"そこの {{count}} 個のポッドは停止します。\",\"host_failed_still_bills\":\"削除するまでマシンは動き、課金されます\",\"host_not_listed\":\"このホストは今一覧にありません。\"},\"coreNotices\":{\"attach_notice\":\"そこの Pod は {{user}} として動作し、そのユーザーのファイルを読み書きできます。\",\"attach_key_notice\":\"そこの Pod は {{user}} として動作し、そのユーザーのファイルを読み書きでき、Pod 用の Kiro API キーを受け取ります。\"}}")
	},
	ko: {
		api: { "client": {
			"proxy_challenge_reload": "액세스 프록시가 요청을 거부했습니다. 탭을 새로 고치세요.",
			"server_temporarily_unavailable_http_status": "서버 사용 불가 (HTTP {{status}})"
		} },
		apps: {
			"backend": {
				"restart_exhausted_message_other": "재시작 {{count}}회 실패. {{app}}을(를) 껐다 켜세요.",
				"restart_exhausted_title": "{{app}}이(가) 계속 다시 시작하지 못하고 있습니다"
			},
			"devFleet": { "manifest": {
				"display_name": "Dev Fleet",
				"page_label": "Dev Fleet"
			} }
		},
		pages: /* @__PURE__ */ JSON.parse("{\"devFleetPage\":{\"applies_the_last_pull_build_the_dashboard_will_b\":\"마지막 풀+빌드를 적용합니다. 페이지가 다시 연결됩니다.\",\"backend_unavailable\":\"백엔드를 사용할 수 없음\",\"branch\":\"브랜치:\",\"build_finished_restarting_gateway\":\"빌드됨. 재시작 중…\",\"build_pending\":\"빌드 대기 중\",\"build_pending_restart_gateway_to_apply_kirocrew\":\"적용하려면 게이트웨이 재시작\",\"building\":\"빌드 중…\",\"built_but_pods_cannot_run_on_this_host_preview_i\":\"빌드됨, 여기서는 포드 불가\",\"cancel\":\"취소\",\"cancel_staged_cutover\":\"준비된 전환 취소\",\"cancel_staged_cutover_2\":\"준비된 전환을 취소할까요?\",\"cannot_remove_the_main_worktree\":\"main 워크트리는 삭제할 수 없습니다\",\"cannot_resolve_worktree_path_for_name\":\"{{name}} 경로 없음\",\"close\":\"닫기\",\"closed_has_unmerged_commits\":\"닫힘, main에 없는 커밋\",\"closed_pr_not_on_main_hint\":\"닫힘, 병합 안 됨: 제거하면 영구 삭제됩니다.\",\"collapse\":\"접기\",\"commits\":\"커밋:\",\"commits_behind_main_2_other\":\"main보다 {{count}}개 커밋 뒤처짐\",\"confirm\":\"확인\",\"conflicts_aborted\":\"충돌 — 중단됨\",\"create_release_worktree\":\"최신 안정 버전 워크트리\",\"created_recently\":\"최근 생성됨\",\"current_step\":\"현재 단계\",\"cutover_staged_run_cmd_to_finish_or_cancel\":\"`{{cmd}}` 후 라이브, 또는 메뉴에서 취소\",\"cutover_staged_run_the_restart_command_to_finish\":\"`{{cmd}}` 후 라이브\",\"delete_anyway\":\"그래도 삭제\",\"design_docs\":\"디자인 문서:\",\"dev_fleet\":\"Dev Fleet\",\"discard_untracked_files\":\"추적되지 않는 파일 {{count}}개도 삭제: {{files}}\",\"discovery_error\":\"탐색 오류\",\"disk\":\"디스크:\",\"disk_usage_unavailable\":\"디스크 사용량을 확인할 수 없습니다\",\"disk_worktrees\":\"디스크(워크트리)\",\"dismiss\":\"닫기\",\"dismiss_sync_status\":\"동기화 상태 닫기\",\"empty_worktree_cannot_be_undone\":\"비어 있음. 되돌릴 수 없습니다.\",\"expand\":\"펼치기\",\"failed\":\"실패\",\"failed_to_load_logs\":\"로그를 불러오지 못했습니다\",\"fetches_latest_main_and_replays_refused_if_dirty\":\"최신 main에 재적용. 충돌 시 중단.\",\"filter_worktrees\":\"워크트리 필터…\",\"filter_worktrees_2\":\"워크트리 필터\",\"finished\":\"완료됨\",\"force_remove\":\"{{name}} 강제 제거\",\"force_remove_confirm_desc_other\":\"워크트리 {{count}}개의 병합 안 된 작업을 삭제합니다. 되돌릴 수 없습니다.\",\"force_remove_confirm_title\":\"워크트리를 강제로 삭제하시겠습니까?\",\"force_remove_warning\":\"제거하면 병합 안 된 작업이 영구 삭제됩니다.\",\"gateway_did_not_come_back_within_60s_reload_the\":\"60초 후에도 게이트웨이가 복귀하지 않음. 페이지를 새로 고치세요.\",\"gateway_restarted_mid_sync_run_lost_check_git_st\":\"동기화 중 게이트웨이 재시작. 풀+빌드를 다시 실행하세요.\",\"git_status_failed\":\"git status 실패\",\"has_unmerged_work_removing_deletes_permanently\":\"병합 안 된 작업 있음: 제거하면 삭제됩니다.\",\"hide_legacy_worktrees\":\"레거시 워크트리 {{n}}개 숨기기\",\"hide_logs\":\"로그 숨기기\",\"issues\":\"이슈:\",\"keep_cutover\":\"전환 유지\",\"keeps_name_the_live_target_and_discards_the_stag\":\"‘{{name}}’ 라이브 유지, ‘{{staged}}’ 전환 취소.\",\"keeps_the_live_checkout_the_live_target_and_disc\":\"{{staged}} 전환 취소\",\"keeps_this_checkout_the_live_target_and_discards\":\"‘{{staged}}’ 전환 취소\",\"kept\":\"유지됨\",\"kept_discard_untracked_hint\":\"임시 파일만 있는 행을 체크하면 파일이 삭제됩니다.\",\"kept_force_hint\":\"체크하면 강제: 병합 안 된 작업 삭제.\",\"legacy_worktrees_hidden_show\":\"레거시 워크트리 {{n}}개 숨김 · 표시\",\"live\":\"라이브\",\"live_checkout_changed_to_name\":\"이제 라이브: ‘{{name}}’\",\"live_state_unknown\":\"라이브 상태를 확인할 수 없음\",\"live_state_unknown_help\":\"라이브 체크아웃 알 수 없음. 라이브로 전환 전에 확인하세요.\",\"live_unverified\":\"라이브?\",\"load_pod_logs\":\"포드 로그 불러오기\",\"loading\":\"불러오는 중…\",\"log\":\"로그 ▴\",\"log_2\":\"로그 ▾\",\"main\":\"· main\",\"make_live\":\"라이브로 전환\",\"make_live_failed\":\"라이브 전환 실패\",\"make_name_live\":\"‘{{name}}’을(를) 라이브로 전환할까요?\",\"make_live_runs_path\":\"다음 시작 시 {{path}} 실행.\",\"marked_live_but_this_install_cant_confirm_it\":\"패키지 설치: 확인 불가\",\"more_actions\":\"추가 작업\",\"no_candidates_found\":\"후보를 찾을 수 없습니다.\",\"no_checkout_found\":\"{{productName}} 체크아웃을 찾을 수 없습니다\",\"no_commits_stale\":\"커밋 없음, 오래됨\",\"no_venv_ui_build_yet_provision_builds_this_workt\":\"빌드 안 됨: 프로비저닝이 빌드\",\"no_worktrees_found\":\"워크트리를 찾을 수 없습니다\",\"nothing_selected\":\"선택된 항목 없음\",\"nothing_to_prune\":\"정리할 항목 없음\",\"nothing_under_the_worktrees_root_yet\":\"워크트리 없음\",\"open\":\"열기\",\"orphan_pods_label\":\"고아 파드 홈: {{value}}\",\"parked_on_branch\":\"{{branch}}에 머물러 있습니다\",\"pending\":\"대기 중\",\"pod_cpu\":\"CPU: {{value}}\",\"pod_cpu_usage\":\"파드 CPU 사용량\",\"pod_home_disk\":\"파드 홈 디스크: {{value}}\",\"pod_home_size\":\"파드 홈: {{value}}\",\"pod_homes_left_on_disk_with_no_live_pod\":\"포드 없는 포드 홈\",\"pod_memory\":\"메모리: {{value}}\",\"pod_memory_of_ceiling\":\"메모리 사용량 / 한도\",\"pod_running_on\":\"포드: 실행 중 :\",\"pod_start_failed\":\"포드 시작 실패\",\"pod_task_chip_other\":\"작업 {{n}}개\",\"pod_task_count\":\"포드 작업\",\"pod_tasks\":\"작업: {{value}}\",\"pod_up_name\":\"포드 실행: {{name}}\",\"pods_are_unavailable_on_this_host\":\"여기서는 포드 불가\",\"pr\":\"PR:\",\"pr_closed_but_branch_has_newer_commits\":\"닫힘, 더 새로운 커밋\",\"pr_closed_but_verification_unavailable_retry\":\"PR 닫힘, 검증 불가: 다시 시도\",\"pr_closed_not_on_main\":\"PR 닫힘 — main에 없음\",\"pr_closed_uncommitted_changes\":\"PR 닫힘 — 커밋되지 않은 변경 사항\",\"pr_merged\":\"PR 병합됨\",\"pr_merged_but_new_commits_pushed_after_merge\":\"병합 후 새 커밋\",\"pr_merged_but_verification_unavailable_retry\":\"PR 병합됨, 검증 불가: 다시 시도\",\"pr_merged_safe_to_remove_runs_git_worktree_remov\":\"PR 병합됨: 제거해도 안전. 되돌릴 수 없습니다.\",\"pr_merged_uncommitted_changes\":\"PR 병합됨, 커밋되지 않은 변경 있음\",\"pr_open_or_unmerged_commits\":\"PR 열림 또는 병합되지 않은 커밋\",\"pr_state_closed\":\"닫힘\",\"pr_state_merged\":\"병합됨\",\"pr_state_open\":\"열림\",\"protected_worktree\":\"보호됨: main 또는 라이브\",\"provision\":\"프로비저닝\",\"provision_failed\":\"프로비저닝 실패\",\"provision_failed_exit_code\":\"프로비저닝 실패(종료 코드 {{code}})\",\"provision_failed_status\":\"프로비저닝 실패({{status}})\",\"provision_failed_to_start\":\"프로비저닝을 시작하지 못했습니다\",\"provision_polling_timed_out_check_pod_logs\":\"프로비저닝 시간 초과. 포드 로그를 확인하세요.\",\"provision_timed_out\":\"프로비저닝 시간 초과\",\"provisioned\":\"프로비저닝됨\",\"provisioning\":\"프로비저닝 중\",\"prune_complete\":\"정리 완료\",\"prune_failed_count_other\":\"정리 실패: {{count}}개\",\"prune_failed_to_start\":\"정리를 시작하지 못했습니다\",\"prune_merged\":\"병합된 항목 정리\",\"prune_preview_failed\":\"정리 미리보기 실패\",\"prune_worktrees\":\"워크트리 정리\",\"pruned_worktrees_other\":\"워크트리 {{count}}개를 정리했습니다\",\"pruned_worktrees_some_failed_other\":\"워크트리 {{count}}개를 정리했습니다({{failed}}개 실패)\",\"pruning_worktrees\":\"워크트리 정리 중\",\"pull_build_2\":\"풀+빌드\",\"pull_build_failed\":\"풀+빌드 실패\",\"pull_build_failed_exit_code_detail\":\"풀+빌드 실패(종료 코드 {{code}}): {{detail}}\",\"pull_build_failed_to_start\":\"풀+빌드를 시작하지 못했습니다\",\"pull_build_main\":\"main 풀 + 빌드\",\"pulls_main_and_rebuilds_6_min_does_not_restart\":\"main을 풀하고 다시 빌드(~6분). 재시작 없음.\",\"pulls_main_rebuilds_then_restarts_keep_page_open\":\"main 풀, 다시 빌드(~6분) 후 재시작.\",\"purpose\":\"목적:\",\"qa_pod_is_running_but_failing_its_health_check\":\"실행 중, 상태 검사 실패\",\"qa_pod_is_running_click_open_to_use_it\":\"실행 중: ‘열기’로 사용\",\"qa_video\":\"QA + 영상\",\"rebase\":\"리베이스\",\"rebase_conflicts\":\"리베이스 충돌\",\"rebase_failed\":\"리베이스 실패\",\"rebase_name\":\"‘{{name}}’을(를) 리베이스할까요?\",\"rebase_onto_main\":\"베이스 브랜치 위로 리베이스\",\"rebased_head\":\"리베이스됨(HEAD {{head}})\",\"refresh\":\"새로 고침\",\"refresh_fleet\":\"플릿 새로 고침\",\"remove\":\"삭제\",\"remove_closed_pr\":\"제거 (닫힌 PR)\",\"remove_name\":\"‘{{name}}’을(를) 제거하시겠습니까?\",\"remove_selected\":\"선택 항목 삭제\",\"removed\":\"삭제됨\",\"removed_name\":\"{{name}}을(를) 삭제했습니다\",\"removes_worktrees_and_stops_pods_cannot_be_undon\":\"워크트리를 삭제하고 포드를 중지합니다. 되돌릴 수 없습니다.\",\"removing\":\"삭제 중\",\"repoint_the_live_gateway_at_this_worktree_restar\":\"라이브 게이트웨이를 여기서 실행(재시작)\",\"repoint_the_live_gateway_back_at_main_restarts_t\":\"라이브 게이트웨이를 main에서 실행(재시작)\",\"restart\":\"재시작\",\"restart_failed\":\"재시작 실패\",\"restart_waits_for_removal\":\"제거가 진행 중입니다. 끝난 후 다시 시도하세요.\",\"restart_gateway\":\"게이트웨이 재시작\",\"restart_gateway_2\":\"게이트웨이를 재시작할까요?\",\"restart_gateway_to_apply_the_new_build\":\"재시작하여 적용\",\"restart_pending\":\"재시작 대기 중\",\"restart_pod\":\"포드 재시작\",\"restarted_name\":\"{{name}}을(를) 재시작했습니다\",\"restarting_completes_the_pending_cutover_boots\":\"현재 체크아웃이 아닌 ‘{{staged}}’(으)로 재시작.\",\"restarting_reconnecting\":\"재시작 중 — 다시 연결하는 중…\",\"rows_count_other\":\"{{n}}행\",\"rows_filtered_count_other\":\"{{shown}} / {{n}}행\",\"scanning_merged\":\"병합된 항목 검색 중…\",\"select\":\"{{name}} 선택\",\"sort_behind\":\"정렬: 뒤처짐\",\"sort_name\":\"정렬: 이름\",\"sort_recent\":\"정렬: 최근\",\"sort_status\":\"정렬: 상태\",\"sort_worktrees\":\"워크트리 정렬\",\"stages_name_as_the_live_target_to_finish_the_undo\":\"`{{cmd}}` 실행 후 ‘{{name}}’ 사용.\",\"stages_the_code_behind_the_live_dashboard_manual\":\"`{{cmd}}` 실행 후 라이브. 빌드된 워크트리 필요.\",\"start\":\"시작\",\"starting\":\"시작 중…\",\"starting_pod_for_name_can_take_1_min\":\"{{name}} 시작 중… (~1분)\",\"stop_pod\":\"포드 중지\",\"stopped_name\":\"{{name}}을(를) 중지했습니다\",\"stopping_pod\":\"포드 중지 중\",\"swaps_the_code_behind_the_live_dashboard_to_this\":\"이 워크트리로 게이트웨이 재시작. 빌드 필요.\",\"switches_the_live_dashboard_back_to_name_and_restarts\":\"‘{{name}}’(으)로 게이트웨이 재시작.\",\"sync_progress\":\"동기화 진행 상황\",\"synced\":\"동기화됨\",\"synced_restart_gateway_to_apply_the_new_build\":\"동기화됨. 재시작하여 적용.\",\"syncing\":\"동기화 중\",\"the_live_gateway_on_this_port_runs_from_this_che\":\"라이브 게이트웨이가 여기서 실행\",\"the_primary_checkout_is_on_branch_not_base\":\"{{base}}가 아닌 {{branch}}: 풀+빌드 거부\",\"the_primary_checkout_this_fleet_is_discovered_fr\":\"기본 체크아웃\",\"tickets\":\"티켓:\",\"toggle_log\":\"로그 전환\",\"toggle_provision_log\":\"프로비저닝 로그 전환\",\"token_mint_failed\":\"토큰 발급 실패\",\"total_disk_used_by_running_pod_homes\":\"포드 홈 디스크 사용량\",\"uncommitted_changes\":\"커밋되지 않은 변경\",\"undo_make_live_failed\":\"대시보드를 이전 버전으로 되돌리지 못했습니다\",\"restore_installed_build\":\"설치된 빌드로 복원\",\"live_target_pinned_notice\":\"대시보드가 설치된 빌드가 아닌 워크트리에서 실행 중입니다.\",\"restore_installed_build_confirm_restart\":\"설치된 빌드로 대시보드를 재시작합니다. 워크트리는 유지됩니다.\",\"restore_installed_build_confirm_clear\":\"‘라이브로 전환’이 준비만 되고 적용되지 않아 재시작하지 않습니다.\",\"restore_installed_build_confirm_manual\":\"마치려면 워크트리 폴더 밖 터미널에서 {{cmd}}를 실행하세요.\",\"restore_installed_build_failed\":\"설치된 빌드로 되돌리지 못했습니다\",\"restore_installed_build_stop_worktree\":\"워크트리 사용 중지\",\"restore_installed_restart_pending\":\"아직 워크트리로 실행 중입니다. 워크트리 폴더 밖에서 {{cmd}}를 실행하면 끝납니다.\",\"undo_to_name\":\"‘{{name}}’(으)로 돌아가기\",\"up_to_date_with_main\":\"main과 최신 상태\",\"verifying\":\"검증 중\",\"waiting_for_the_new_gateway_process_the_page_rel\":\"복귀하면 페이지가 새로 고쳐집니다.\",\"worktrees_created_under_a_previous_repository_na\":\"이전 저장소 이름으로 생성\",\"add_host\":\"호스트 추가\",\"add_host_failed\":\"호스트를 추가하지 못했습니다\",\"api_key\":\"API 키\",\"api_key_removed\":\"API 키 제거됨\",\"api_key_saved\":\"저장된 키가 있습니다.\",\"aws_profile\":\"AWS 프로필\",\"branches\":\"브랜치\",\"host_kind\":\"호스트 종류\",\"host_online\":\"온라인\",\"host_starting\":\"시작 중\",\"hosts\":\"호스트\",\"hosts_unavailable\":\"호스트를 읽지 못했습니다\",\"no_aws_profiles\":\"등록된 AWS 프로필 없음\",\"no_branch_matches\":\"일치 없음\",\"no_output_yet\":\"(아직 출력 없음)\",\"no_pod_running\":\"실행 중인 포드가 없습니다.\",\"pod_sign_in\":\"포드 로그인\",\"pods_on_host\":\"{{host}}의 포드\",\"pods_on_this_computer\":\"이 컴퓨터의 포드\",\"pr_state_draft\":\"초안\",\"region\":\"리전\",\"remove_host_desc\":\"머신과 그 안의 모든 것이 삭제됩니다. 되돌릴 수 없습니다.\",\"remove_host_failed\":\"호스트를 삭제하지 못했습니다\",\"remove_host_name\":\"호스트 {{name}} 삭제\",\"remove_key\":\"키 삭제\",\"replace_key\":\"키 교체\",\"save\":\"저장\",\"set_up\":\"설정\",\"sign_in_api_key\":\"Kiro API 키\",\"sign_in_failed\":\"포드 로그인을 저장하지 못했습니다\",\"sign_in_help\":\"키는 Kiro Crew가 보관하며 다시 표시되지 않습니다.\",\"sign_in_host\":\"이 컴퓨터의 로그인\",\"sign_in_saved\":\"포드 로그인을 저장했습니다\",\"sign_in_unavailable\":\"포드 로그인을 읽지 못했습니다\",\"size\":\"크기\",\"stage_merged\":\"병합됨\",\"stage_not_built\":\"빌드 안 됨\",\"stage_ready\":\"준비됨\",\"stage_ready_hint\":\"빌드됨: 포드 시작\",\"stage_running\":\"실행 중\",\"stage_unhealthy\":\"비정상\",\"start_pod\":\"포드 시작\",\"this_computer\":\"이 컴퓨터\",\"host_pods_other\":\"포드 {{n}}개\",\"sync_timed_out\":\"30분 후 시간 초과\",\"prune_not_processed\":\"처리 안 됨\",\"logs_empty\":\"(비어 있음)\",\"notes\":\"알림\",\"pr_number_state\":\"#{{number}} {{state}}\",\"notes_count_other\":\"알림 {{n}}개\",\"host_cancelled\":\"취소됨\",\"host_failed\":\"실패\",\"host_label\":\"이름(선택)\",\"host_launch_started\":\"시작됨 (~10분)\",\"host_limit_reached\":\"호스트 한도 도달. 먼저 하나를 제거하세요.\",\"host_needs_sign_in\":\"로그인 대기 중\",\"host_removed_when\":\"{{when}} 제거\",\"host_removing\":\"{{name}} 제거 중\",\"host_stopped\":\"중지됨\",\"hosts_need_newer\":\"호스트에는 최신 Kiro Crew 필요\",\"hosts_not_approved\":\"앱에서 Dev Fleet의 새 액세스를 승인하세요.\",\"lifetime_hours\":\"수명(시간)\",\"profile_registered\":\"프로필 {{name}} 등록됨\",\"profiles_cannot_list\":\"프로필 목록에는 AWS CLI v2 필요\",\"profiles_unavailable\":\"AWS 프로필을 읽을 수 없습니다\",\"region_placeholder\":\"프로필의 리전\",\"register_profile_failed\":\"프로필을 등록할 수 없습니다\",\"remove_host\":\"머신 삭제\",\"sign_in_needs_newer\":\"최신 Kiro Crew 필요\",\"sign_in_not_approved\":\"앱에서 Dev Fleet의 새 액세스를 승인하세요.\",\"step_connect\":\"연결 중\",\"step_preflight\":\"확인 중\",\"step_provision\":\"프로비저닝 중\",\"step_signin\":\"로그인 중\",\"host_up_unsigned\":\"실행 중, 로그인 안 됨\",\"host_sign_in_with_key\":\"API 키로 로그인\",\"pod_open_forward\":\"{{host}}의 {{name}} 열림 (2시간 링크)\",\"pod_starting_on_host\":\"{{host}}에서 {{name}} 시작 중 ({{commit}})\",\"pod_dirty_not_shipped\":\"{{name}}의 커밋 안 된 변경은 전송 안 됨\",\"remote_phase\":\"{{host}}: {{phase}}\",\"remote_failed\":\"포드가 시작되지 않았습니다.\",\"host_removing_state\":\"제거 중\",\"host_removal_failed\":\"제거 실패\",\"host_removal_retry\":\"시도: {{n}}\",\"host_pods_of_max\":\"Pod {{n}} / {{max}}\",\"host_pod_limit\":\"호스트 가득 참 (포드 {{n}}/{{max}})\",\"remote_link_open\":\"링크 열림, {{when}} 닫힘\",\"close_link\":\"링크 닫기\",\"link_closed\":\"{{name}} 링크 닫힘\",\"host_not_ready_note\":\"{{host}}이(가) 아직 온라인이 아닙니다.\",\"pods_limits_not_enforced\":\"포드 제한 없음\",\"pods_unreadable\":\"포드를 읽을 수 없음: {{reason}}\",\"host_pods_unknown\":\"포드 알 수 없음\",\"machine_name\":\"머신 이름\",\"machine_name_after\":\"{{prefix}} 뒤의 머신 이름\",\"machine_name_rule\":\"{{prefix}} 뒤 최대 {{max}}자\",\"machine_name_none_fits\":\"이 레인에 맞는 이름 없음\",\"host_failed_note\":\"{{host}} 실패. 레일에서 제거하세요.\",\"pod_process_died\":\"프로세스 종료됨\",\"pod_process_died_hint\":\"충돌 또는 kill. ‘포드 시작’으로 다시 시작.\",\"host_code_help\":\"로그인 페이지에 이 코드를 입력하세요.\",\"host_code_open\":\"로그인 페이지 열기\",\"host_code_new\":\"새 코드 표시\",\"host_code_signed_in\":\"이미 로그인됨.\",\"host_code_not_waiting\":\"대기 중인 로그인 없음.\",\"host_code_unreadable\":\"코드가 반환되지 않음.\",\"host_code_settings\":\"Remote Crew 설정\",\"host_sign_in_legend\":\"Kiro에 로그인\",\"host_sign_in_with_code\":\"코드로 로그인\",\"host_sign_in_skip\":\"로그인 안 함\",\"no_aws_profiles_anywhere\":\"AWS 프로필 없음. 먼저 aws configure를 실행하세요.\",\"pod_state_unknown\":\"상태 알 수 없음\",\"pod_state_unknown_hint\":\"포드를 읽을 수 없음\",\"sign_in_in_effect\":\"적용 중\",\"sign_in_key_works\":\"작동함\",\"sign_in_key_missing\":\"저장된 키 없음\",\"sign_in_host_works\":\"작동함\",\"sign_in_host_needs\":\"로그인과 미리 보기 필요\",\"new_pod_from_source\":\"소스에서 새 포드\",\"source_help\":\"{{host}}에서 시작합니다.\",\"source_search\":\"브랜치, #PR 또는 커밋\",\"source_choose\":\"소스\",\"source_use_typed\":\"{{text}} 사용\",\"source_group_channels\":\"채널\",\"source_group_insider\":\"Insider 버전\",\"source_group_stable\":\"안정 버전\",\"source_group_lts\":\"LTS 버전\",\"source_group_configured\":\"구성된 채널\",\"source_group_prs\":\"열린 풀 리퀘스트\",\"source_group_branches\":\"브랜치\",\"source_main_sub\":\"최신 커밋, {{commit}}\",\"source_nightly_sub\":\"main {{commit}}, 빌드 {{built}}\",\"source_newest\":\"최신: {{version}}\",\"source_channel_pinned\":\"{{label}}: 고정 커밋\",\"source_channel_empty\":\"나열된 버전 없음\",\"source_channel_skipped\":\"채널 건너뜀: {{reason}}\",\"source_owner_only_remote\":\"소유자 전용 (리모트 {{remote}})\",\"source_pr_by\":\"작성자: {{author}}\",\"source_fork\":\"포크\",\"source_fork_confirm\":\"{{author}}의 포크 #{{number}}({{commit}})는 본인 권한으로 실행됩니다. 그래도 시작.\",\"source_fork_no_head\":\"#{{number}}의 헤드 커밋을 읽을 수 없어 시작할 수 없습니다.\",\"source_more_rows\":\"{{n}}개 더: 입력해 좁히기\",\"source_older\":\"이전 버전: stable:0.9.0처럼 입력\",\"source_no_gh\":\"풀 리퀘스트 목록은 gh 로그인 필요\",\"source_reset_needed\":\"Windows 포드는 다시 시작할 수 없습니다. 업데이트하면 데이터가 삭제됩니다.\",\"source_reset_go\":\"데이터 삭제 후 다시 시작\",\"source_list_failed\":\"소스를 나열할 수 없음\",\"source_stop_after\":\"중단 시점\",\"source_stop_worktree\":\"워크트리만\",\"source_stop_build\":\"빌드만, 시작 안 함\",\"source_stop_start\":\"빌드 후 시작\",\"source_remote_builds\":\"{{host}}에서 빌드\",\"source_existing\":\"{{name}} 업데이트, fast-forward만\",\"source_build_note\":\"배포된 빌드 아님\",\"source_start\":\"빌드 후 시작\",\"source_build\":\"빌드\",\"source_make_worktree\":\"워크트리 만들기\",\"source_update_rebuild\":\"업데이트 후 다시 빌드\",\"source_start_failed\":\"시작할 수 없음\",\"source_steps\":\"단계\",\"source_job_head\":\"{{host}}의 {{source}}\",\"source_step_resolve\":\"커밋 찾기\",\"source_step_fetch\":\"가져오기\",\"source_step_worktree\":\"워크트리\",\"source_step_build\":\"빌드\",\"source_step_start\":\"포드 시작\",\"source_state_pending\":\"대기 중\",\"source_state_active\":\"실행 중\",\"source_state_done\":\"완료\",\"source_state_skipped\":\"건너뜀\",\"source_state_failed\":\"실패\",\"source_done_up\":\"포드 {{name}}이(가) 실행 중입니다.\",\"source_done_stopped\":\"{{name}} 준비됨, 시작 안 함\",\"source_ended_ok\":\"{{name}} 준비됨\",\"source_moved\":\"{{name}} 이동: {{at}} → {{now}}\",\"source_pull_rebuild\":\"풀하고 다시 빌드\",\"sign_in_host_login\":\"이 컴퓨터의 Kiro Crew 로그인\",\"sign_in_reason_locked\":\"이 빌드에서 잠김\",\"sign_in_reason_not_signed_in\":\"이 컴퓨터에서 로그인\",\"sign_in_reason_no_lend\":\"앱에서 승인\",\"sign_in_reason_not_allowed\":\"저장하면 켜짐\",\"sign_in_reason_unknown\":\"작동 안 함\",\"host_code_lapsed\":\"코드 만료\",\"host_code_left\":\"{{n}}초 남음\",\"host_code_ran_out\":\"코드 만료\",\"host_pod_key_sent\":\"포드 키 전송됨\",\"host_pods_signed_in_too\":\"이 호스트의 포드도 로그인\",\"host_pods_not_signed_in\":\"이 호스트의 포드는 로그인 안 됨\",\"pod_problem_locked\":\"로그아웃: 이 빌드에서 잠김\",\"pod_problem_not_allowed\":\"로그아웃: 포드 로그인을 선택하세요\",\"pod_problem_no_lend_grant\":\"로그아웃: 앱에서 승인\",\"pod_problem_no_host_gateway\":\"로그아웃: Kiro Crew 실행 후 재시작\",\"pod_problem_host_not_signed_in\":\"로그아웃: 이 컴퓨터에서 로그인\",\"sign_in_not_set_up\":\"설정 안 됨\",\"sign_in_old_host_on\":\"설정 안 됨: 미리 보기가 켜져야만 작동.\",\"sign_in_old_host_off\":\"설정 안 됨: 새 포드는 로그아웃 상태로 시작.\",\"sign_in_open_apps\":\"앱에서 Dev Fleet 열기\",\"sign_in_recheck\":\"다시 확인\",\"host_elapsed_min\":\"{{n}}분\",\"host_state_step\":\"{{state}}: {{step}}, {{elapsed}}\",\"host_state_step_only\":\"{{state}}: {{step}}\",\"reason_details\":\"자세히\",\"remote_row_clean\":\"남겨진 변경 없음\",\"remote_row_commit\":\"전송함 {{commit}}\",\"remote_row_dirty\":\"커밋 안 된 변경 미전송\",\"remote_row_phase\":\"단계: {{phase}}\",\"remote_stuck_job\":\"{{phase}} {{n}}분째, 호스트 작업 중지됨.\",\"remote_stuck_phase\":\"{{phase}} {{n}}분째, 변화 없음.\",\"remote_stuck_title\":\"포드가 멈췄을 수 있음\",\"pods_limits_tip\":\"여기에는 systemd 없음: 메모리, CPU, 작업 제한이 꺼지고 충돌한 포드는 중지된 채로 남습니다.\",\"source_build_tip\":\"다음 버전과 소스 빌드로 표시되며 이 컴퓨터의 엔진을 사용합니다.\",\"host_removing_for\":\"제거 중, {{n}}초\",\"remote_job_gone\":\"호스트 작업이 끝났습니다.\",\"remote_phase_timed_out\":\"단계 시간 초과.\",\"remote_job_stopped\":\"호스트 작업이 중지됨.\",\"already_running\":\"이미 실행 중\",\"already_stopped\":\"이미 중지됨\",\"recorded_for_next_boot\":\"실행 상태 유지. 다음 시작 시 적용\",\"already_gone\":\"이미 제거됨\",\"provision_elsewhere\":\"다른 곳에서 빌드 중\",\"live_changed_elsewhere\":\"다른 곳에서 변경됨\",\"add_host_billed\":\"내 계정에 과금되는 머신\",\"host_count_of_max\":\"{{live}} / {{max}}\",\"removed_after_h\":\"{{hours}}시간 후 제거\",\"hours_short\":\"{{n}}시간\",\"host_options\":\"옵션\",\"profile_new\":\"새로 추가\",\"pod_reading\":\"읽는 중\",\"pod_sign_in_host\":\"호스트 로그인\",\"pod_sign_in_api_key\":\"API 키\",\"pod_sign_in_host_login\":\"이 컴퓨터\",\"pod_sign_in_none\":\"로그아웃\",\"host_nothing_created\":\"생성된 것 없음\",\"host_forget\":\"잊기\",\"host_forget_at\":\"{{when}} 잊기\",\"host_may_remain\":\"아직 비용이 들 수 있습니다.\",\"host_not_forgotten\":\"잊지 못함\",\"host_removal_next\":\"다음 {{when}}\",\"checkout_set_label\":\"checkout 선택\",\"host_removing_note\":\"{{host}} 제거 중.\",\"host_removal_failed_note\":\"{{host}} 제거 실패. 다시 시도합니다.\",\"pod_host_removing\":\"호스트 제거 중\",\"remote_sent\":\"{{size}} 전송, {{s}}초\",\"remote_sent_thin\":\"얇은 팩\",\"remote_sent_whole\":\"전체 팩\",\"remote_sent_nothing\":\"이미 호스트에 있음\",\"remote_sent_public\":\"공개 main에서\",\"remote_pack_whole\":\"전체 전송: 여기 객체가 없음.\",\"change\":\"변경\",\"checkout_path\":\"경로\",\"checkout_env_override\":\"KIROCREW_DEVFLEET_REPO가 우선.\",\"checkout_own_risk\":\"Kiro Crew 실행 위치: Pull+Build가 재빌드.\",\"fetch_bases_offer\":\"가져와서 다음엔 작게 전송\",\"fetch_bases_what\":\"{{n}}개 버전, 약 {{mib}} MiB\",\"fetch_bases_on\":\"먼저 가져오기: 켜짐\",\"turn_off\":\"끄기\",\"nothing_sent\":\"보낸 것 없음\",\"sent_size\":\"{{size}} 보냄\",\"rebuilding\":\"다시 빌드 중\",\"new_machine\":\"새 머신\",\"existing_machine\":\"기존 머신\",\"ssh_destination\":\"SSH 대상\",\"ssh_destination_placeholder\":\"별칭 또는 user@host\",\"ssh_port\":\"포트\",\"can_run_pods\":\"Pod 실행 가능\",\"cannot_run_pods\":\"Pod 실행 불가\",\"run_in_terminal\":\"터미널에서 실행\",\"copy\":\"복사\",\"key_not_checked_details\":\"ssh 설정이 이 호스트의 키를 확인하지 않습니다.\",\"not_ready\":\"준비 안 됨\",\"detach_host_name\":\"{{name}} 분리\",\"detach_keeps\":\"분리해도 머신과 파일은 남습니다.\",\"also_delete_pods_folder\":\"호스트 Pod 폴더도 삭제\",\"detach\":\"분리\",\"host_detached\":\"{{name}} 분리됨\",\"host_other_app\":\"다른 앱용으로 연결됨\",\"attach_user_tip\":\"SSH 사용자 확인 중\",\"pod_sign_in_differs_tip\":\"Pod 설정: {{mode}}\",\"key_remove_pending\":\"키 삭제 대기 중\",\"key_acknowledge\":\"키 받기 허용\",\"owner_must_read\":\"이 머신의 소유자가 확인해야 합니다:\",\"provider\":\"공급자\",\"billed_for\":\"과금: {{what}}\",\"size_vcpu\":\"{{n}} vCPU\",\"size_gb\":\"{{n}} GB\",\"inferred_not_fetched\":\"선택할 때까지 가져오거나 바꾸지 않습니다.\",\"not_fetched\":\"가져오지 않음\",\"host_attached\":\"머신 연결됨\",\"host_attached_no_pods\":\"연결됐지만 아직 포드를 실행할 수 없음\",\"detach_stops_pods_other\":\"그곳의 포드 {{count}}개는 중지됩니다.\",\"host_failed_still_bills\":\"제거할 때까지 머신이 실행되고 요금이 듭니다\",\"host_not_listed\":\"이 호스트는 지금 목록에 없습니다.\"},\"coreNotices\":{\"attach_notice\":\"그곳의 Pod는 {{user}}(으)로 실행되며 그 사용자의 파일을 읽고 변경할 수 있습니다.\",\"attach_key_notice\":\"그곳의 Pod는 {{user}}(으)로 실행되며 그 사용자의 파일을 읽고 변경할 수 있고, Pod용 Kiro API 키를 받습니다.\"}}")
	},
	pt: {
		api: { "client": {
			"proxy_challenge_reload": "O proxy de acesso recusou. Recarregue a aba.",
			"server_temporarily_unavailable_http_status": "Servidor indisponível (HTTP {{status}})"
		} },
		apps: {
			"backend": {
				"restart_exhausted_message_many": "Reinício falhou {{count}} vezes. Desligue e ligue o {{app}}.",
				"restart_exhausted_message_one": "Reinício falhou {{count}} vez. Desligue e ligue o {{app}}.",
				"restart_exhausted_message_other": "Reinício falhou {{count}} vezes. Desligue e ligue o {{app}}.",
				"restart_exhausted_title": "{{app}} não consegue reiniciar"
			},
			"devFleet": { "manifest": {
				"display_name": "Dev Fleet",
				"page_label": "Dev Fleet"
			} }
		},
		pages: /* @__PURE__ */ JSON.parse("{\"devFleetPage\":{\"applies_the_last_pull_build_the_dashboard_will_b\":\"Aplica o último Pull+Build. A página reconecta.\",\"backend_unavailable\":\"Backend indisponível\",\"branch\":\"Branch:\",\"build_finished_restarting_gateway\":\"Compilado. Reiniciando…\",\"build_pending\":\"build pendente\",\"build_pending_restart_gateway_to_apply_kirocrew\":\"Reinicie o gateway para aplicar\",\"building\":\"Compilando…\",\"built_but_pods_cannot_run_on_this_host_preview_i\":\"Compilado; pods não rodam aqui\",\"cancel\":\"Cancelar\",\"cancel_staged_cutover\":\"Cancelar a troca preparada\",\"cancel_staged_cutover_2\":\"Cancelar a troca preparada?\",\"cannot_remove_the_main_worktree\":\"Não é possível remover a worktree principal\",\"cannot_resolve_worktree_path_for_name\":\"Sem caminho para {{name}}\",\"close\":\"Fechar\",\"closed_has_unmerged_commits\":\"Fechado, commits fora do main\",\"closed_pr_not_on_main_hint\":\"Fechado, não mesclado: remover apaga de vez.\",\"collapse\":\"Recolher\",\"commits\":\"Commits:\",\"commits_behind_main_2_many\":\"{{count}} commits atrás do main\",\"commits_behind_main_2_one\":\"{{count}} commit atrás do main\",\"commits_behind_main_2_other\":\"{{count}} commits atrás do main\",\"confirm\":\"Confirmar\",\"conflicts_aborted\":\"Conflitos — abortado\",\"create_release_worktree\":\"Worktree da última estável\",\"created_recently\":\"criada recentemente\",\"current_step\":\"etapa atual\",\"cutover_staged_run_cmd_to_finish_or_cancel\":\"Ativo após `{{cmd}}`, ou cancele no menu\",\"cutover_staged_run_the_restart_command_to_finish\":\"Ativo após `{{cmd}}`\",\"delete_anyway\":\"Excluir mesmo assim\",\"design_docs\":\"Documentos de design:\",\"dev_fleet\":\"Frota Dev\",\"discard_untracked_files\":\"Também apaga {{count}} arquivos não rastreados: {{files}}\",\"discovery_error\":\"Erro de descoberta\",\"disk\":\"Disco:\",\"disk_usage_unavailable\":\"Uso de disco indisponível\",\"disk_worktrees\":\"Disco (worktrees)\",\"dismiss\":\"Descartar\",\"dismiss_sync_status\":\"Descartar status de sincronização\",\"empty_worktree_cannot_be_undone\":\"Vazio. Não pode ser desfeito.\",\"expand\":\"Expandir\",\"failed\":\"Falhou\",\"failed_to_load_logs\":\"Falha ao carregar os logs\",\"fetches_latest_main_and_replays_refused_if_dirty\":\"Reaplica sobre o main mais recente. Aborta em conflito.\",\"filter_worktrees\":\"Filtrar worktrees…\",\"filter_worktrees_2\":\"Filtrar worktrees\",\"finished\":\"Concluído\",\"force_remove\":\"Forçar remoção de {{name}}\",\"force_remove_confirm_desc_many\":\"Apaga o trabalho não mesclado de {{count}} worktrees. Não pode ser desfeito.\",\"force_remove_confirm_desc_one\":\"Apaga o trabalho não mesclado de {{count}} worktree. Não pode ser desfeito.\",\"force_remove_confirm_desc_other\":\"Apaga o trabalho não mesclado de {{count}} worktrees. Não pode ser desfeito.\",\"force_remove_confirm_title\":\"Forçar remoção das worktrees?\",\"force_remove_warning\":\"Remover apaga o trabalho não mesclado de vez.\",\"gateway_did_not_come_back_within_60s_reload_the\":\"Gateway não voltou em 60 s. Recarregue a página.\",\"gateway_restarted_mid_sync_run_lost_check_git_st\":\"Gateway reiniciou durante o sync. Rode o Pull+Build de novo.\",\"git_status_failed\":\"git status falhou\",\"has_unmerged_work_removing_deletes_permanently\":\"Trabalho não mesclado: remover apaga.\",\"hide_legacy_worktrees\":\"Ocultar {{n}} worktrees legadas\",\"hide_logs\":\"Ocultar logs\",\"issues\":\"Issues:\",\"keep_cutover\":\"Manter a troca\",\"keeps_name_the_live_target_and_discards_the_stag\":\"“{{name}}” segue ativo; a troca para “{{staged}}” é descartada.\",\"keeps_the_live_checkout_the_live_target_and_disc\":\"Descarta a troca para {{staged}}\",\"keeps_this_checkout_the_live_target_and_discards\":\"Descarta a troca para “{{staged}}”\",\"kept\":\"Mantidas\",\"kept_discard_untracked_hint\":\"Marcar uma linha de rascunhos apaga seus arquivos.\",\"kept_force_hint\":\"Marque para forçar: apaga trabalho não mesclado.\",\"legacy_worktrees_hidden_show\":\"{{n}} worktrees legadas ocultas · Mostrar\",\"live\":\"ativo\",\"live_checkout_changed_to_name\":\"Ativo: “{{name}}”\",\"live_state_unknown\":\"Estado ativo indisponível\",\"live_state_unknown_help\":\"Checkout ativo desconhecido. Pergunte antes de ativar.\",\"live_unverified\":\"ativo?\",\"load_pod_logs\":\"Carregar os logs do pod\",\"loading\":\"Carregando…\",\"log\":\"log ▴\",\"log_2\":\"log ▾\",\"main\":\"· main\",\"make_live\":\"Tornar ativa\",\"make_live_failed\":\"Falha ao tornar ativa\",\"make_name_live\":\"Tornar “{{name}}” ativa?\",\"make_live_runs_path\":\"O próximo início usa {{path}}.\",\"marked_live_but_this_install_cant_confirm_it\":\"Instalação empacotada: não confirmado\",\"more_actions\":\"Mais ações\",\"no_candidates_found\":\"Nenhum candidato encontrado.\",\"no_checkout_found\":\"Nenhum checkout do {{productName}} encontrado\",\"no_commits_stale\":\"sem commits, desatualizada\",\"no_venv_ui_build_yet_provision_builds_this_workt\":\"Não compilado: Provisionar compila\",\"no_worktrees_found\":\"Nenhuma worktree encontrada\",\"nothing_selected\":\"Nada selecionado\",\"nothing_to_prune\":\"Nada para limpar\",\"nothing_under_the_worktrees_root_yet\":\"Ainda sem worktrees\",\"open\":\"Abrir\",\"orphan_pods_label\":\"Homes de pods órfãos: {{value}}\",\"parked_on_branch\":\"Parado em {{branch}}\",\"pending\":\"Pendente\",\"pod_cpu\":\"CPU: {{value}}\",\"pod_cpu_usage\":\"Uso de CPU do pod\",\"pod_home_disk\":\"Disco de homes de pods: {{value}}\",\"pod_home_size\":\"Home do pod: {{value}}\",\"pod_homes_left_on_disk_with_no_live_pod\":\"Homes de pod sem pod\",\"pod_memory\":\"Memória: {{value}}\",\"pod_memory_of_ceiling\":\"Memória usada / limite\",\"pod_running_on\":\"Pod: em execução em :\",\"pod_start_failed\":\"Falha ao iniciar o pod\",\"pod_task_chip_many\":\"{{n}} tarefas\",\"pod_task_chip_one\":\"{{n}} tarefa\",\"pod_task_chip_other\":\"{{n}} tarefas\",\"pod_task_count\":\"Tarefas do pod\",\"pod_tasks\":\"Tarefas: {{value}}\",\"pod_up_name\":\"Pod ativo: {{name}}\",\"pods_are_unavailable_on_this_host\":\"Pods indisponíveis aqui\",\"pr\":\"PR:\",\"pr_closed_but_branch_has_newer_commits\":\"Fechado, commits mais novos\",\"pr_closed_but_verification_unavailable_retry\":\"PR fechado, não verificado: tente de novo\",\"pr_closed_not_on_main\":\"PR fechado — não está em main\",\"pr_closed_uncommitted_changes\":\"PR fechado — alterações não confirmadas\",\"pr_merged\":\"PR mesclado\",\"pr_merged_but_new_commits_pushed_after_merge\":\"Mesclado, depois novos commits\",\"pr_merged_but_verification_unavailable_retry\":\"PR mesclado, não verificado: tente de novo\",\"pr_merged_safe_to_remove_runs_git_worktree_remov\":\"PR mesclado: pode remover. Não pode ser desfeito.\",\"pr_merged_uncommitted_changes\":\"PR mesclado, alterações não commitadas\",\"pr_open_or_unmerged_commits\":\"PR aberto ou commits não mesclados\",\"pr_state_closed\":\"fechada\",\"pr_state_merged\":\"mesclada\",\"pr_state_open\":\"aberta\",\"protected_worktree\":\"Protegido: main ou ativo\",\"provision\":\"Provisionar\",\"provision_failed\":\"Falha no provisionamento\",\"provision_failed_exit_code\":\"Falha no provisionamento (saída {{code}})\",\"provision_failed_status\":\"Falha no provisionamento ({{status}})\",\"provision_failed_to_start\":\"Falha ao iniciar o provisionamento\",\"provision_polling_timed_out_check_pod_logs\":\"Provisionamento expirou. Veja os logs do pod.\",\"provision_timed_out\":\"Tempo do provisionamento esgotado\",\"provisioned\":\"Provisionada\",\"provisioning\":\"Provisionando\",\"prune_complete\":\"Limpeza concluída\",\"prune_failed_count_many\":\"Limpeza: {{count}} com falha\",\"prune_failed_count_one\":\"Limpeza: {{count}} com falha\",\"prune_failed_count_other\":\"Limpeza: {{count}} com falha\",\"prune_failed_to_start\":\"Falha ao iniciar a limpeza\",\"prune_merged\":\"Limpar mescladas\",\"prune_preview_failed\":\"Falha na prévia da limpeza\",\"prune_worktrees\":\"Limpar worktrees\",\"pruned_worktrees_many\":\"{{count}} worktrees limpos\",\"pruned_worktrees_one\":\"{{count}} worktree limpo\",\"pruned_worktrees_other\":\"{{count}} worktrees limpos\",\"pruned_worktrees_some_failed_many\":\"{{count}} worktrees limpos ({{failed}} com falha)\",\"pruned_worktrees_some_failed_one\":\"{{count}} worktree limpo ({{failed}} com falha)\",\"pruned_worktrees_some_failed_other\":\"{{count}} worktrees limpos ({{failed}} com falha)\",\"pruning_worktrees\":\"Limpando worktrees\",\"pull_build_2\":\"Pull+Build\",\"pull_build_failed\":\"Pull+Build falhou\",\"pull_build_failed_exit_code_detail\":\"Falha no Pull+Build (saída {{code}}): {{detail}}\",\"pull_build_failed_to_start\":\"Falha ao iniciar o Pull+Build\",\"pull_build_main\":\"Pull + Build do main\",\"pulls_main_and_rebuilds_6_min_does_not_restart\":\"Puxa o main e compila (~6 min). Sem reinício.\",\"pulls_main_rebuilds_then_restarts_keep_page_open\":\"Puxa o main, compila (~6 min) e reinicia.\",\"purpose\":\"Objetivo:\",\"qa_pod_is_running_but_failing_its_health_check\":\"Rodando, falha na verificação\",\"qa_pod_is_running_click_open_to_use_it\":\"Rodando: Abrir para usar\",\"qa_video\":\"QA + vídeo\",\"rebase\":\"Rebase\",\"rebase_conflicts\":\"Conflitos de rebase\",\"rebase_failed\":\"Falha no rebase\",\"rebase_name\":\"Fazer rebase de “{{name}}”?\",\"rebase_onto_main\":\"Rebase sobre a branch base\",\"rebased_head\":\"Rebase concluído (HEAD {{head}})\",\"refresh\":\"Atualizar\",\"refresh_fleet\":\"Atualizar frota\",\"remove\":\"Remover\",\"remove_closed_pr\":\"Remover (PR fechado)\",\"remove_name\":\"Remover “{{name}}”?\",\"remove_selected\":\"Remover selecionadas\",\"removed\":\"Removido\",\"removed_name\":\"{{name}} removida\",\"removes_worktrees_and_stops_pods_cannot_be_undon\":\"Remove as worktrees e para os pods. Não pode ser desfeito.\",\"removing\":\"Removendo\",\"repoint_the_live_gateway_at_this_worktree_restar\":\"Rodar o gateway ativo daqui (reinicia)\",\"repoint_the_live_gateway_back_at_main_restarts_t\":\"Rodar o gateway ativo do main (reinicia)\",\"restart\":\"Reiniciar\",\"restart_failed\":\"Falha ao reiniciar\",\"restart_waits_for_removal\":\"Uma remoção está em andamento. Tente depois.\",\"restart_gateway\":\"Reiniciar gateway\",\"restart_gateway_2\":\"Reiniciar o gateway?\",\"restart_gateway_to_apply_the_new_build\":\"reinicie para aplicar\",\"restart_pending\":\"Reinício pendente\",\"restart_pod\":\"Reiniciar o pod\",\"restarted_name\":\"{{name}} reiniciado\",\"restarting_completes_the_pending_cutover_boots\":\"Reinicia em “{{staged}}”, não no checkout atual.\",\"restarting_reconnecting\":\"Reiniciando — reconectando…\",\"rows_count_many\":\"{{n}} linhas\",\"rows_count_one\":\"{{n}} linha\",\"rows_count_other\":\"{{n}} linhas\",\"rows_filtered_count_many\":\"{{shown}} / {{n}} linhas\",\"rows_filtered_count_one\":\"{{shown}} / {{n}} linha\",\"rows_filtered_count_other\":\"{{shown}} / {{n}} linhas\",\"scanning_merged\":\"Procurando mescladas…\",\"select\":\"Selecionar {{name}}\",\"sort_behind\":\"Ordenar: atrás\",\"sort_name\":\"Ordenar: nome\",\"sort_recent\":\"Ordenar: recentes\",\"sort_status\":\"Ordenar: status\",\"sort_worktrees\":\"Ordenar worktrees\",\"stages_name_as_the_live_target_to_finish_the_undo\":\"Usa “{{name}}” depois de `{{cmd}}`.\",\"stages_the_code_behind_the_live_dashboard_manual\":\"Ativo após `{{cmd}}`. Exige um worktree compilado.\",\"start\":\"Iniciar\",\"starting\":\"iniciando…\",\"starting_pod_for_name_can_take_1_min\":\"Iniciando {{name}}… (~1 min)\",\"stop_pod\":\"Parar o pod\",\"stopped_name\":\"{{name}} interrompido\",\"stopping_pod\":\"Parando o pod\",\"swaps_the_code_behind_the_live_dashboard_to_this\":\"Reinicia o gateway neste worktree. Exige um build.\",\"switches_the_live_dashboard_back_to_name_and_restarts\":\"Reinicia o gateway em “{{name}}”.\",\"sync_progress\":\"Progresso da sincronização\",\"synced\":\"Sincronizada\",\"synced_restart_gateway_to_apply_the_new_build\":\"Sincronizado. Reinicie para aplicar.\",\"syncing\":\"Sincronizando\",\"the_live_gateway_on_this_port_runs_from_this_che\":\"O gateway ativo roda daqui\",\"the_primary_checkout_is_on_branch_not_base\":\"Em {{branch}}, não {{base}}: Pull+Build recusado\",\"the_primary_checkout_this_fleet_is_discovered_fr\":\"Checkout principal\",\"tickets\":\"Tickets:\",\"toggle_log\":\"Alternar log\",\"toggle_provision_log\":\"Alternar log de provisionamento\",\"token_mint_failed\":\"Falha ao gerar o token\",\"total_disk_used_by_running_pod_homes\":\"Disco das homes de pod\",\"uncommitted_changes\":\"alterações não commitadas\",\"undo_make_live_failed\":\"Não foi possível voltar o painel\",\"restore_installed_build\":\"Restaurar a versão instalada\",\"live_target_pinned_notice\":\"O painel usa um worktree, não a versão instalada.\",\"restore_installed_build_confirm_restart\":\"Reinicia o painel na versão instalada. Seus worktrees são mantidos.\",\"restore_installed_build_confirm_clear\":\"“Tornar ativa” foi preparado e nunca aplicado: nada reinicia.\",\"restore_installed_build_confirm_manual\":\"Para concluir, execute {{cmd}} em um terminal fora dos worktrees.\",\"restore_installed_build_failed\":\"Não foi possível restaurar a versão instalada\",\"restore_installed_build_stop_worktree\":\"Parar de usar o worktree\",\"restore_installed_restart_pending\":\"O worktree ainda está ativo. Para concluir, execute {{cmd}} fora dos worktrees.\",\"undo_to_name\":\"Voltar para {{name}}\",\"up_to_date_with_main\":\"atualizada com o main\",\"verifying\":\"Verificando\",\"waiting_for_the_new_gateway_process_the_page_rel\":\"A página recarrega quando voltar.\",\"worktrees_created_under_a_previous_repository_na\":\"Criado com um nome de repo antigo\",\"add_host\":\"Adicionar host\",\"add_host_failed\":\"Não foi possível adicionar o host\",\"api_key\":\"Chave de API\",\"api_key_removed\":\"Chave de API removida\",\"api_key_saved\":\"Há uma chave salva.\",\"aws_profile\":\"Perfil da AWS\",\"branches\":\"Branches\",\"host_kind\":\"Tipo de host\",\"host_online\":\"Online\",\"host_starting\":\"Iniciando\",\"hosts\":\"Hosts\",\"hosts_unavailable\":\"Não foi possível ler os hosts\",\"no_aws_profiles\":\"Nenhum perfil AWS registrado\",\"no_branch_matches\":\"Nada encontrado\",\"no_output_yet\":\"(ainda sem saída)\",\"no_pod_running\":\"Nenhum pod rodando.\",\"pod_sign_in\":\"Login dos pods\",\"pods_on_host\":\"Pods em {{host}}\",\"pods_on_this_computer\":\"Pods neste computador\",\"pr_state_draft\":\"rascunho\",\"region\":\"Região\",\"remove_host_desc\":\"Apaga a máquina e tudo nela. Não pode ser desfeito.\",\"remove_host_failed\":\"Não foi possível remover o host\",\"remove_host_name\":\"Remover o host {{name}}\",\"remove_key\":\"Remover a chave\",\"replace_key\":\"Substituir a chave\",\"save\":\"Salvar\",\"set_up\":\"Configurar\",\"sign_in_api_key\":\"Chave de API do Kiro\",\"sign_in_failed\":\"Não foi possível salvar o login dos pods\",\"sign_in_help\":\"O Kiro Crew guarda a chave; ela não é mais exibida.\",\"sign_in_host\":\"Login deste computador\",\"sign_in_saved\":\"Login dos pods salvo\",\"sign_in_unavailable\":\"Não foi possível ler o login dos pods\",\"size\":\"Tamanho\",\"stage_merged\":\"Mesclada\",\"stage_not_built\":\"Não compilada\",\"stage_ready\":\"Pronta\",\"stage_ready_hint\":\"Compilado: inicie um pod\",\"stage_running\":\"Rodando\",\"stage_unhealthy\":\"Com falha\",\"start_pod\":\"Iniciar pod\",\"this_computer\":\"Este computador\",\"host_pods_one\":\"{{n}} pod\",\"host_pods_many\":\"{{n}} de pods\",\"host_pods_other\":\"{{n}} pods\",\"sync_timed_out\":\"Expirou após 30 min\",\"prune_not_processed\":\"Não processado\",\"logs_empty\":\"(vazio)\",\"notes\":\"Avisos\",\"pr_number_state\":\"#{{number}} {{state}}\",\"notes_count_one\":\"{{n}} aviso\",\"notes_count_many\":\"{{n}} de avisos\",\"notes_count_other\":\"{{n}} avisos\",\"host_cancelled\":\"Cancelado\",\"host_failed\":\"Falhou\",\"host_label\":\"Nome (opcional)\",\"host_launch_started\":\"Início em andamento (~10 min)\",\"host_limit_reached\":\"Limite de hosts atingido. Remova um antes.\",\"host_needs_sign_in\":\"Aguardando seu login\",\"host_removed_when\":\"removido {{when}}\",\"host_removing\":\"Removendo {{name}}\",\"host_stopped\":\"Parado\",\"hosts_need_newer\":\"Hosts exigem um Kiro Crew mais novo\",\"hosts_not_approved\":\"Aprove o novo acesso do Dev Fleet em Apps.\",\"lifetime_hours\":\"Duração (horas)\",\"profile_registered\":\"Perfil {{name}} registrado\",\"profiles_cannot_list\":\"Exige AWS CLI v2 para listar perfis\",\"profiles_unavailable\":\"Não foi possível ler os perfis da AWS\",\"region_placeholder\":\"A região do perfil\",\"register_profile_failed\":\"Não foi possível registrar o perfil\",\"remove_host\":\"Excluir máquina\",\"sign_in_needs_newer\":\"Exige um Kiro Crew mais novo\",\"sign_in_not_approved\":\"Aprove o novo acesso do Dev Fleet em Apps.\",\"step_connect\":\"Conectando\",\"step_preflight\":\"Verificando\",\"step_provision\":\"Provisionando\",\"step_signin\":\"Fazendo login\",\"host_up_unsigned\":\"Ativo, sem login\",\"host_sign_in_with_key\":\"Login com chave de API\",\"pod_open_forward\":\"{{name}} aberto em {{host}} (link de 2 h)\",\"pod_starting_on_host\":\"Iniciando {{name}} em {{host}} ({{commit}})\",\"pod_dirty_not_shipped\":\"Alterações sem commit de {{name}} não enviadas\",\"remote_phase\":\"Em {{host}}: {{phase}}\",\"remote_failed\":\"O pod não iniciou.\",\"host_removing_state\":\"Removendo\",\"host_removal_failed\":\"Falha ao remover\",\"host_removal_retry\":\"tentativas: {{n}}\",\"host_pods_of_max\":\"{{n}} de {{max}} pods\",\"host_pod_limit\":\"Host cheio ({{n}} de {{max}} pods)\",\"remote_link_open\":\"Link aberto, fecha {{when}}\",\"close_link\":\"Fechar link\",\"link_closed\":\"Link para {{name}} fechado\",\"host_not_ready_note\":\"{{host}} ainda não está online.\",\"pods_limits_not_enforced\":\"Sem limites de pod\",\"pods_unreadable\":\"Pods ilegíveis: {{reason}}\",\"host_pods_unknown\":\"pods desconhecidos\",\"machine_name\":\"Nome da máquina\",\"machine_name_after\":\"Nome da máquina, depois de {{prefix}}\",\"machine_name_rule\":\"Após {{prefix}}, até {{max}} caracteres\",\"machine_name_none_fits\":\"Nenhum nome serve para esta via\",\"host_failed_note\":\"{{host}} falhou. Remova na barra lateral.\",\"pod_process_died\":\"Processo encerrado\",\"pod_process_died_hint\":\"Caiu ou foi encerrado. Iniciar pod reinicia.\",\"host_code_help\":\"Digite este código na página de login.\",\"host_code_open\":\"Abrir página de login\",\"host_code_new\":\"Mostrar um novo código\",\"host_code_signed_in\":\"Já conectado.\",\"host_code_not_waiting\":\"Nenhum login pendente.\",\"host_code_unreadable\":\"Nenhum código recebido.\",\"host_code_settings\":\"Configurações do Remote Crew\",\"host_sign_in_legend\":\"Fazer login no Kiro\",\"host_sign_in_with_code\":\"Login com um código\",\"host_sign_in_skip\":\"Deixar sem login\",\"no_aws_profiles_anywhere\":\"Sem perfis AWS. Rode aws configure antes.\",\"pod_state_unknown\":\"Estado desconhecido\",\"pod_state_unknown_hint\":\"Pods ilegíveis\",\"sign_in_in_effect\":\"em uso\",\"sign_in_key_works\":\"Funciona\",\"sign_in_key_missing\":\"Sem chave\",\"sign_in_host_works\":\"Funciona\",\"sign_in_host_needs\":\"Exige login e a prévia\",\"new_pod_from_source\":\"Novo pod a partir de uma origem\",\"source_help\":\"Inicia em {{host}}.\",\"source_search\":\"Branch, #PR ou commit\",\"source_choose\":\"Origem\",\"source_use_typed\":\"Usar {{text}}\",\"source_group_channels\":\"Canais\",\"source_group_insider\":\"Versões Insider\",\"source_group_stable\":\"Versões estáveis\",\"source_group_lts\":\"Versões LTS\",\"source_group_configured\":\"Canais configurados\",\"source_group_prs\":\"Pull requests abertos\",\"source_group_branches\":\"Branches\",\"source_main_sub\":\"commit mais recente, {{commit}}\",\"source_nightly_sub\":\"main em {{commit}}, compilado {{built}}\",\"source_newest\":\"mais recente: {{version}}\",\"source_channel_pinned\":\"{{label}}: commit fixado\",\"source_channel_empty\":\"nenhuma versão listada\",\"source_channel_skipped\":\"Canal ignorado: {{reason}}\",\"source_owner_only_remote\":\"Só o dono (remoto {{remote}})\",\"source_pr_by\":\"por {{author}}\",\"source_fork\":\"Fork\",\"source_fork_confirm\":\"O fork #{{number}} de {{author}} ({{commit}}) roda como você. Iniciar assim.\",\"source_fork_no_head\":\"Não foi possível ler o commit de topo de #{{number}}; não pode iniciar.\",\"source_more_rows\":\"Mais {{n}}: digite para filtrar\",\"source_older\":\"Antigas: digite uma versão, ex. stable:0.9.0\",\"source_no_gh\":\"Entre no gh para listar PRs\",\"source_reset_needed\":\"Um pod no Windows não reinicia. Atualizá-lo apaga os dados dele.\",\"source_reset_go\":\"Apagar os dados e reiniciar\",\"source_list_failed\":\"Não foi possível listar fontes\",\"source_stop_after\":\"Parar depois de\",\"source_stop_worktree\":\"Só a worktree\",\"source_stop_build\":\"Compilar, sem iniciar\",\"source_stop_start\":\"Compilar e iniciar\",\"source_remote_builds\":\"{{host}} compila\",\"source_existing\":\"Atualiza {{name}}, só fast-forward\",\"source_build_note\":\"Não é a versão publicada\",\"source_start\":\"Compilar e iniciar\",\"source_build\":\"Compilar\",\"source_make_worktree\":\"Criar a worktree\",\"source_update_rebuild\":\"Atualizar e recompilar\",\"source_start_failed\":\"Não foi possível iniciar\",\"source_steps\":\"Etapas\",\"source_job_head\":\"{{source}} em {{host}}\",\"source_step_resolve\":\"Encontrar o commit\",\"source_step_fetch\":\"Buscar\",\"source_step_worktree\":\"Worktree\",\"source_step_build\":\"Compilar\",\"source_step_start\":\"Iniciar o pod\",\"source_state_pending\":\"aguardando\",\"source_state_active\":\"em execução\",\"source_state_done\":\"concluído\",\"source_state_skipped\":\"ignorado\",\"source_state_failed\":\"falhou\",\"source_done_up\":\"O pod {{name}} está ativo.\",\"source_done_stopped\":\"{{name}} pronto, não iniciado\",\"source_ended_ok\":\"{{name}} está pronto\",\"source_moved\":\"{{name}} mudou: {{at}} → {{now}}\",\"source_pull_rebuild\":\"Fazer pull e recompilar\",\"sign_in_host_login\":\"O login do Kiro Crew deste computador\",\"sign_in_reason_locked\":\"Bloqueado por esta versão\",\"sign_in_reason_not_signed_in\":\"Faça login neste computador\",\"sign_in_reason_no_lend\":\"Aprove em Apps\",\"sign_in_reason_not_allowed\":\"Salve para ativar\",\"sign_in_reason_unknown\":\"Não funciona\",\"host_code_lapsed\":\"Código expirou\",\"host_code_left\":\"faltam {{n}} s\",\"host_code_ran_out\":\"Código expirou\",\"host_pod_key_sent\":\"chave de pod enviada\",\"host_pods_signed_in_too\":\"Pods nele também conectados\",\"host_pods_not_signed_in\":\"Pods nele sem login\",\"pod_problem_locked\":\"Sem login: bloqueado por esta versão\",\"pod_problem_not_allowed\":\"Sem login: escolha um login de pod\",\"pod_problem_no_lend_grant\":\"Sem login: aprove em Apps\",\"pod_problem_no_host_gateway\":\"Sem login: reinicie quando o Kiro Crew rodar\",\"pod_problem_host_not_signed_in\":\"Sem login: entre neste computador\",\"sign_in_not_set_up\":\"Não configurado\",\"sign_in_old_host_on\":\"Não configurado: só com a prévia ligada.\",\"sign_in_old_host_off\":\"Não configurado: novos pods começam sem login.\",\"sign_in_open_apps\":\"Abrir o Dev Fleet em Apps\",\"sign_in_recheck\":\"Verificar de novo\",\"host_elapsed_min\":\"{{n}} min\",\"host_state_step\":\"{{state}}: {{step}}, {{elapsed}}\",\"host_state_step_only\":\"{{state}}: {{step}}\",\"reason_details\":\"Detalhes\",\"remote_row_clean\":\"nada ficou para trás\",\"remote_row_commit\":\"enviado {{commit}}\",\"remote_row_dirty\":\"alterações sem commit não enviadas\",\"remote_row_phase\":\"fase: {{phase}}\",\"remote_stuck_job\":\"{{phase}} há {{n}} min; tarefa do host parada.\",\"remote_stuck_phase\":\"{{phase}} há {{n}} min, sem mudança.\",\"remote_stuck_title\":\"Pod pode estar travado\",\"pods_limits_tip\":\"Sem systemd: limites de memória, CPU e tarefas desligados, e um pod que cai fica parado.\",\"source_build_tip\":\"Mostra a próxima versão e um build do código-fonte, e usa o motor deste computador.\",\"host_removing_for\":\"Removendo, {{n}} s\",\"remote_job_gone\":\"Tarefa do host terminou.\",\"remote_phase_timed_out\":\"Etapa demorou demais.\",\"remote_job_stopped\":\"Tarefa do host parada.\",\"already_running\":\"Já em execução\",\"already_stopped\":\"Já parado\",\"recorded_for_next_boot\":\"Mantido em execução; vale no próximo início\",\"already_gone\":\"Já removido\",\"provision_elsewhere\":\"Compilando em outro lugar\",\"live_changed_elsewhere\":\"Alterado em outro lugar\",\"add_host_billed\":\"Máquina cobrada na sua conta\",\"host_count_of_max\":\"{{live}} de {{max}}\",\"removed_after_h\":\"removida após {{hours}} h\",\"hours_short\":\"{{n}} h\",\"host_options\":\"Opções\",\"profile_new\":\"novo\",\"pod_reading\":\"Lendo\",\"pod_sign_in_host\":\"Login do host\",\"pod_sign_in_api_key\":\"Chave de API\",\"pod_sign_in_host_login\":\"Este computador\",\"pod_sign_in_none\":\"Desconectado\",\"host_nothing_created\":\"Nada criado\",\"host_forget\":\"Esquecer\",\"host_forget_at\":\"Esquecer {{when}}\",\"host_may_remain\":\"Isto ainda pode custar dinheiro.\",\"host_not_forgotten\":\"Não esquecido\",\"host_removal_next\":\"próxima {{when}}\",\"checkout_set_label\":\"Escolher o checkout\",\"host_removing_note\":\"{{host}} está sendo removido.\",\"host_removal_failed_note\":\"Falha ao remover {{host}}. O Kiro Crew tenta de novo.\",\"pod_host_removing\":\"Host sendo removido\",\"remote_sent\":\"Enviado {{size}}, {{s}} s\",\"remote_sent_thin\":\"pacote fino\",\"remote_sent_whole\":\"pacote inteiro\",\"remote_sent_nothing\":\"Já está no host\",\"remote_sent_public\":\"Do main público\",\"remote_pack_whole\":\"Enviado inteiro: faltam objetos aqui.\",\"change\":\"Mudar\",\"checkout_path\":\"Caminho\",\"checkout_env_override\":\"KIROCREW_DEVFLEET_REPO tem prioridade.\",\"checkout_own_risk\":\"Roda o Kiro Crew: Pull+Build o recompila.\",\"fetch_bases_offer\":\"Buscar e enviar menos na próxima vez\",\"fetch_bases_what\":\"{{n}} versões, ~{{mib}} MiB\",\"fetch_bases_on\":\"Buscar antes: sim\",\"turn_off\":\"Desligar\",\"nothing_sent\":\"Nada enviado\",\"sent_size\":\"{{size}} enviados\",\"rebuilding\":\"Reconstruindo\",\"new_machine\":\"Máquina nova\",\"existing_machine\":\"Máquina existente\",\"ssh_destination\":\"Destino SSH\",\"ssh_destination_placeholder\":\"alias ou user@host\",\"ssh_port\":\"Porta\",\"can_run_pods\":\"Pode rodar pods\",\"cannot_run_pods\":\"Não pode rodar pods\",\"run_in_terminal\":\"Rode no seu terminal\",\"copy\":\"Copiar\",\"key_not_checked_details\":\"Sua configuração ssh não verifica a chave deste host.\",\"not_ready\":\"Não está pronto\",\"detach_host_name\":\"Desanexar {{name}}\",\"detach_keeps\":\"Desanexar mantém a máquina e os arquivos.\",\"also_delete_pods_folder\":\"Apagar também a pasta de pods\",\"detach\":\"Desanexar\",\"host_detached\":\"{{name}} desanexado\",\"host_other_app\":\"Conectado para outro app\",\"attach_user_tip\":\"Aguardando o usuário SSH\",\"pod_sign_in_differs_tip\":\"Os pods usam {{mode}}\",\"key_remove_pending\":\"Remoção da chave pendente\",\"key_acknowledge\":\"Deixar receber a chave\",\"owner_must_read\":\"O dono da máquina precisa confirmar isto:\",\"provider\":\"Provedor\",\"billed_for\":\"Cobrado: {{what}}\",\"size_vcpu\":\"{{n}} vCPU\",\"size_gb\":\"{{n}} GB\",\"inferred_not_fetched\":\"Nada é buscado nem alterado até você escolhê-lo.\",\"not_fetched\":\"não buscado\",\"host_attached\":\"Máquina conectada\",\"host_attached_no_pods\":\"Máquina conectada, mas ainda não pode rodar pods\",\"detach_stops_pods_one\":\"O pod dela lá é parado.\",\"detach_stops_pods_other\":\"Os {{count}} pods dela lá são parados.\",\"host_failed_still_bills\":\"A máquina ainda roda e cobra até ser removida\",\"host_not_listed\":\"Este host não está na lista agora.\",\"detach_stops_pods_many\":\"Os {{count}} pods dela lá são parados.\"},\"coreNotices\":{\"attach_notice\":\"Um pod ali roda como {{user}} e pode ler e alterar os arquivos desse usuário.\",\"attach_key_notice\":\"Um pod ali roda como {{user}}, pode ler e alterar os arquivos desse usuário e recebe a chave de API do Kiro dos pods.\"}}")
	},
	ru: {
		api: { "client": {
			"proxy_challenge_reload": "Прокси доступа отклонил запрос. Перезагрузите вкладку.",
			"server_temporarily_unavailable_http_status": "Сервер недоступен (HTTP {{status}})"
		} },
		apps: {
			"backend": {
				"restart_exhausted_message_few": "Перезапуск не удался {{count}} раз. Выключите и включите {{app}}.",
				"restart_exhausted_message_many": "Перезапуск не удался {{count}} раз. Выключите и включите {{app}}.",
				"restart_exhausted_message_one": "Перезапуск не удался {{count}} раз. Выключите и включите {{app}}.",
				"restart_exhausted_message_other": "Перезапуск не удался {{count}} раз. Выключите и включите {{app}}.",
				"restart_exhausted_title": "{{app}} не удаётся перезапустить"
			},
			"devFleet": { "manifest": {
				"display_name": "Dev Fleet",
				"page_label": "Dev Fleet"
			} }
		},
		pages: /* @__PURE__ */ JSON.parse("{\"devFleetPage\":{\"applies_the_last_pull_build_the_dashboard_will_b\":\"Применяет последний Pull+Build. Страница переподключится.\",\"backend_unavailable\":\"Бэкенд недоступен\",\"branch\":\"Ветка:\",\"build_finished_restarting_gateway\":\"Собрано. Перезапуск…\",\"build_pending\":\"сборка ожидается\",\"build_pending_restart_gateway_to_apply_kirocrew\":\"Перезапустите шлюз для применения\",\"building\":\"Сборка…\",\"built_but_pods_cannot_run_on_this_host_preview_i\":\"Собрано; поды здесь не работают\",\"cancel\":\"Отмена\",\"cancel_staged_cutover\":\"Отменить подготовленное переключение\",\"cancel_staged_cutover_2\":\"Отменить подготовленное переключение?\",\"cannot_remove_the_main_worktree\":\"Нельзя удалить основной worktree\",\"cannot_resolve_worktree_path_for_name\":\"Нет пути для {{name}}\",\"close\":\"Закрыть\",\"closed_has_unmerged_commits\":\"Закрыт, коммиты не в main\",\"closed_pr_not_on_main_hint\":\"Закрыт, не влит: удаление сотрёт его навсегда.\",\"collapse\":\"Свернуть\",\"commits\":\"Коммиты:\",\"commits_behind_main_2_few\":\"отстаёт от main на {{count}} коммита\",\"commits_behind_main_2_many\":\"отстаёт от main на {{count}} коммитов\",\"commits_behind_main_2_one\":\"отстаёт от main на {{count}} коммит\",\"commits_behind_main_2_other\":\"отстаёт от main на {{count}} коммита\",\"confirm\":\"Подтвердить\",\"conflicts_aborted\":\"Конфликты — прервано\",\"create_release_worktree\":\"Worktree последней stable\",\"created_recently\":\"создан недавно\",\"current_step\":\"текущий шаг\",\"cutover_staged_run_cmd_to_finish_or_cancel\":\"Активен после `{{cmd}}` или отмените в меню\",\"cutover_staged_run_the_restart_command_to_finish\":\"Активен после `{{cmd}}`\",\"delete_anyway\":\"Всё равно удалить\",\"design_docs\":\"Проектные документы:\",\"dev_fleet\":\"Флот разработки\",\"discard_untracked_files\":\"Также удалит {{count}} неотслеживаемых файлов: {{files}}\",\"discovery_error\":\"Ошибка обнаружения\",\"disk\":\"Диск:\",\"disk_usage_unavailable\":\"Данные об использовании диска недоступны\",\"disk_worktrees\":\"Диск (worktree)\",\"dismiss\":\"Скрыть\",\"dismiss_sync_status\":\"Скрыть статус синхронизации\",\"empty_worktree_cannot_be_undone\":\"Пуст. Не отменить.\",\"expand\":\"Развернуть\",\"failed\":\"Ошибка\",\"failed_to_load_logs\":\"Не удалось загрузить логи\",\"fetches_latest_main_and_replays_refused_if_dirty\":\"Переносит на свежий main. При конфликте прерывает.\",\"filter_worktrees\":\"Фильтр worktree…\",\"filter_worktrees_2\":\"Фильтр worktree\",\"finished\":\"Завершено\",\"force_remove\":\"Принудительно удалить {{name}}\",\"force_remove_confirm_desc_few\":\"Удалит невлитую работу в {{count}} worktree. Не отменить.\",\"force_remove_confirm_desc_many\":\"Удалит невлитую работу в {{count}} worktree. Не отменить.\",\"force_remove_confirm_desc_one\":\"Удалит невлитую работу в {{count}} worktree. Не отменить.\",\"force_remove_confirm_desc_other\":\"Удалит невлитую работу в {{count}} worktree. Не отменить.\",\"force_remove_confirm_title\":\"Принудительно удалить worktree?\",\"force_remove_warning\":\"Удаление сотрёт невлитую работу навсегда.\",\"gateway_did_not_come_back_within_60s_reload_the\":\"Шлюз не вернулся за 60 с. Перезагрузите страницу.\",\"gateway_restarted_mid_sync_run_lost_check_git_st\":\"Шлюз перезапустился во время sync. Повторите Pull+Build.\",\"git_status_failed\":\"git status завершился с ошибкой\",\"has_unmerged_work_removing_deletes_permanently\":\"Есть невлитая работа: удаление сотрёт её.\",\"hide_legacy_worktrees\":\"Скрыть устаревшие worktree: {{n}}\",\"hide_logs\":\"Скрыть логи\",\"issues\":\"Задачи:\",\"keep_cutover\":\"Оставить переключение\",\"keeps_name_the_live_target_and_discards_the_stag\":\"«{{name}}» остаётся активным; переход на «{{staged}}» отменён.\",\"keeps_the_live_checkout_the_live_target_and_disc\":\"Отменяет переход на {{staged}}\",\"keeps_this_checkout_the_live_target_and_discards\":\"Отменяет переход на «{{staged}}»\",\"kept\":\"Сохранено\",\"kept_discard_untracked_hint\":\"Отметка строки с черновиками удалит её файлы.\",\"kept_force_hint\":\"Отметьте для принуждения: сотрёт невлитую работу.\",\"legacy_worktrees_hidden_show\":\"Скрыто устаревших worktree: {{n}} · Показать\",\"live\":\"активный\",\"live_checkout_changed_to_name\":\"Активен: «{{name}}»\",\"live_state_unknown\":\"Состояние live недоступно\",\"live_state_unknown_help\":\"Активный checkout неизвестен. Спросите перед активацией.\",\"live_unverified\":\"активный?\",\"load_pod_logs\":\"Загрузить логи pod\",\"loading\":\"Загрузка…\",\"log\":\"лог ▴\",\"log_2\":\"лог ▾\",\"main\":\"· main\",\"make_live\":\"Сделать активным\",\"make_live_failed\":\"Не удалось сделать активным\",\"make_name_live\":\"Сделать «{{name}}» активным?\",\"make_live_runs_path\":\"Следующий запуск использует {{path}}.\",\"marked_live_but_this_install_cant_confirm_it\":\"Пакетная установка: не подтверждено\",\"more_actions\":\"Другие действия\",\"no_candidates_found\":\"Кандидаты не найдены.\",\"no_checkout_found\":\"Локальная копия {{productName}} не найдена\",\"no_commits_stale\":\"нет коммитов, устарел\",\"no_venv_ui_build_yet_provision_builds_this_workt\":\"Не собран: подготовка соберёт его\",\"no_worktrees_found\":\"Не найдено ни одного worktree\",\"nothing_selected\":\"Ничего не выбрано\",\"nothing_to_prune\":\"Нечего очищать\",\"nothing_under_the_worktrees_root_yet\":\"Пока нет worktree\",\"open\":\"Открыть\",\"orphan_pods_label\":\"Осиротевшие домашние каталоги подов: {{value}}\",\"parked_on_branch\":\"Осталась на {{branch}}\",\"pending\":\"В ожидании\",\"pod_cpu\":\"ЦП: {{value}}\",\"pod_cpu_usage\":\"Использование ЦП пода\",\"pod_home_disk\":\"Диск домашних каталогов подов: {{value}}\",\"pod_home_size\":\"Домашний каталог пода: {{value}}\",\"pod_homes_left_on_disk_with_no_live_pod\":\"Домашние каталоги без пода\",\"pod_memory\":\"Память: {{value}}\",\"pod_memory_of_ceiling\":\"Память / лимит\",\"pod_running_on\":\"Pod: работает на :\",\"pod_start_failed\":\"Не удалось запустить pod\",\"pod_task_chip_few\":\"{{n}} задачи\",\"pod_task_chip_many\":\"{{n}} задач\",\"pod_task_chip_one\":\"{{n}} задача\",\"pod_task_chip_other\":\"{{n}} задачи\",\"pod_task_count\":\"Задачи пода\",\"pod_tasks\":\"Задачи: {{value}}\",\"pod_up_name\":\"pod запущен: {{name}}\",\"pods_are_unavailable_on_this_host\":\"Поды здесь недоступны\",\"pr\":\"PR:\",\"pr_closed_but_branch_has_newer_commits\":\"Закрыт, новые коммиты\",\"pr_closed_but_verification_unavailable_retry\":\"PR закрыт, не проверен: повторите\",\"pr_closed_not_on_main\":\"PR закрыт — отсутствует в main\",\"pr_closed_uncommitted_changes\":\"PR закрыт — есть незакоммиченные изменения\",\"pr_merged\":\"PR влит\",\"pr_merged_but_new_commits_pushed_after_merge\":\"Влит, затем новые коммиты\",\"pr_merged_but_verification_unavailable_retry\":\"PR влит, не проверен: повторите\",\"pr_merged_safe_to_remove_runs_git_worktree_remov\":\"PR влит: можно удалить. Не отменить.\",\"pr_merged_uncommitted_changes\":\"PR влит, есть незакоммиченные изменения\",\"pr_open_or_unmerged_commits\":\"PR открыт или есть невлитые коммиты\",\"pr_state_closed\":\"закрыт\",\"pr_state_merged\":\"слит\",\"pr_state_open\":\"открыт\",\"protected_worktree\":\"Защищён: main или активный\",\"provision\":\"Подготовить\",\"provision_failed\":\"Не удалось подготовить\",\"provision_failed_exit_code\":\"Не удалось подготовить (код выхода {{code}})\",\"provision_failed_status\":\"Не удалось подготовить ({{status}})\",\"provision_failed_to_start\":\"Не удалось запустить подготовку\",\"provision_polling_timed_out_check_pod_logs\":\"Время подготовки вышло. Проверьте логи пода.\",\"provision_timed_out\":\"Подготовка истекла по времени\",\"provisioned\":\"Подготовлено\",\"provisioning\":\"Подготовка\",\"prune_complete\":\"Очистка завершена\",\"prune_failed_count_few\":\"Не удалось очистить {{count}} worktree\",\"prune_failed_count_many\":\"Не удалось очистить {{count}} worktree\",\"prune_failed_count_one\":\"Не удалось очистить {{count}} worktree\",\"prune_failed_count_other\":\"Не удалось очистить {{count}} worktree\",\"prune_failed_to_start\":\"Не удалось запустить очистку\",\"prune_merged\":\"Очистить влитые\",\"prune_preview_failed\":\"Не удалось показать предпросмотр очистки\",\"prune_worktrees\":\"Очистить worktree\",\"pruned_worktrees_few\":\"Очищено {{count}} worktree\",\"pruned_worktrees_many\":\"Очищено {{count}} worktree\",\"pruned_worktrees_one\":\"Очищен {{count}} worktree\",\"pruned_worktrees_other\":\"Очищено {{count}} worktree\",\"pruned_worktrees_some_failed_few\":\"Очищено {{count}} worktree (не удалось: {{failed}})\",\"pruned_worktrees_some_failed_many\":\"Очищено {{count}} worktree (не удалось: {{failed}})\",\"pruned_worktrees_some_failed_one\":\"Очищен {{count}} worktree (не удалось: {{failed}})\",\"pruned_worktrees_some_failed_other\":\"Очищено {{count}} worktree (не удалось: {{failed}})\",\"pruning_worktrees\":\"Очистка worktree\",\"pull_build_2\":\"Pull+Build\",\"pull_build_failed\":\"Сбой Pull + Build\",\"pull_build_failed_exit_code_detail\":\"Pull+Build не удался (код выхода {{code}}): {{detail}}\",\"pull_build_failed_to_start\":\"Не удалось запустить Pull+Build\",\"pull_build_main\":\"Pull + Build для main\",\"pulls_main_and_rebuilds_6_min_does_not_restart\":\"Тянет main и собирает (~6 мин). Без перезапуска.\",\"pulls_main_rebuilds_then_restarts_keep_page_open\":\"Тянет main, собирает (~6 мин), затем перезапускает.\",\"purpose\":\"Назначение:\",\"qa_pod_is_running_but_failing_its_health_check\":\"Работает, проверка здоровья не проходит\",\"qa_pod_is_running_click_open_to_use_it\":\"Работает: откройте, чтобы использовать\",\"qa_video\":\"QA + видео\",\"rebase\":\"Перебазировать\",\"rebase_conflicts\":\"Конфликты при rebase\",\"rebase_failed\":\"Rebase не удался\",\"rebase_name\":\"Перебазировать «{{name}}»?\",\"rebase_onto_main\":\"Перебазировать на базовую ветку\",\"rebased_head\":\"Перебазировано (HEAD {{head}})\",\"refresh\":\"Обновить\",\"refresh_fleet\":\"Обновить список\",\"remove\":\"Удалить\",\"remove_closed_pr\":\"Удалить (PR закрыт)\",\"remove_name\":\"Удалить «{{name}}»?\",\"remove_selected\":\"Удалить выбранные\",\"removed\":\"Удалён\",\"removed_name\":\"Удалено: {{name}}\",\"removes_worktrees_and_stops_pods_cannot_be_undon\":\"Удаляет worktree и останавливает pod. Отменить нельзя.\",\"removing\":\"Удаление\",\"repoint_the_live_gateway_at_this_worktree_restar\":\"Запустить активный шлюз отсюда (перезапуск)\",\"repoint_the_live_gateway_back_at_main_restarts_t\":\"Запустить активный шлюз из main (перезапуск)\",\"restart\":\"Перезапустить\",\"restart_failed\":\"Не удалось перезапустить\",\"restart_waits_for_removal\":\"Идёт удаление. Повторите после.\",\"restart_gateway\":\"Перезапустить шлюз\",\"restart_gateway_2\":\"Перезапустить шлюз?\",\"restart_gateway_to_apply_the_new_build\":\"перезапустите для применения\",\"restart_pending\":\"Ожидает перезапуска\",\"restart_pod\":\"Перезапустить pod\",\"restarted_name\":\"Перезапущено: {{name}}\",\"restarting_completes_the_pending_cutover_boots\":\"Перезапуск на «{{staged}}», а не на текущем checkout.\",\"restarting_reconnecting\":\"Перезапуск — переподключение…\",\"rows_count_few\":\"{{n}} строки\",\"rows_count_many\":\"{{n}} строк\",\"rows_count_one\":\"{{n}} строка\",\"rows_count_other\":\"{{n}} строки\",\"rows_filtered_count_few\":\"{{shown}} / {{n}} строки\",\"rows_filtered_count_many\":\"{{shown}} / {{n}} строк\",\"rows_filtered_count_one\":\"{{shown}} / {{n}} строка\",\"rows_filtered_count_other\":\"{{shown}} / {{n}} строки\",\"scanning_merged\":\"Поиск влитых…\",\"select\":\"Выбрать {{name}}\",\"sort_behind\":\"Сортировка: отставание\",\"sort_name\":\"Сортировка: имя\",\"sort_recent\":\"Сортировка: недавние\",\"sort_status\":\"Сортировка: статус\",\"sort_worktrees\":\"Сортировка worktree\",\"stages_name_as_the_live_target_to_finish_the_undo\":\"Использует «{{name}}» после `{{cmd}}`.\",\"stages_the_code_behind_the_live_dashboard_manual\":\"Активен после `{{cmd}}`. Нужен собранный worktree.\",\"start\":\"Запустить\",\"starting\":\"запуск…\",\"starting_pod_for_name_can_take_1_min\":\"Запуск {{name}}… (~1 мин)\",\"stop_pod\":\"Остановить pod\",\"stopped_name\":\"Остановлено: {{name}}\",\"stopping_pod\":\"Остановка pod\",\"swaps_the_code_behind_the_live_dashboard_to_this\":\"Перезапускает шлюз на этом worktree. Нужна сборка.\",\"switches_the_live_dashboard_back_to_name_and_restarts\":\"Перезапускает шлюз на «{{name}}».\",\"sync_progress\":\"Ход синхронизации\",\"synced\":\"Синхронизировано\",\"synced_restart_gateway_to_apply_the_new_build\":\"Синхронизировано. Перезапустите для применения.\",\"syncing\":\"Синхронизация\",\"the_live_gateway_on_this_port_runs_from_this_che\":\"Активный шлюз работает отсюда\",\"the_primary_checkout_is_on_branch_not_base\":\"На {{branch}}, не {{base}}: Pull+Build отклонён\",\"the_primary_checkout_this_fleet_is_discovered_fr\":\"Основной checkout\",\"tickets\":\"Тикеты:\",\"toggle_log\":\"Показать/скрыть журнал\",\"toggle_provision_log\":\"Показать/скрыть журнал подготовки\",\"token_mint_failed\":\"Не удалось выпустить токен\",\"total_disk_used_by_running_pod_homes\":\"Диск домашних каталогов подов\",\"uncommitted_changes\":\"незакоммиченные изменения\",\"undo_make_live_failed\":\"Не удалось вернуть предыдущую версию панели\",\"restore_installed_build\":\"Вернуть установленную сборку\",\"live_target_pinned_notice\":\"Панель работает из worktree, а не из установленной сборки.\",\"restore_installed_build_confirm_restart\":\"Перезапускает панель на установленной сборке. Worktree сохраняются.\",\"restore_installed_build_confirm_clear\":\"«Сделать активным» было подготовлено, но не применено: перезапуска не будет.\",\"restore_installed_build_confirm_manual\":\"Чтобы завершить, выполните {{cmd}} в терминале вне папок worktree.\",\"restore_installed_build_failed\":\"Не удалось вернуть установленную сборку\",\"restore_installed_build_stop_worktree\":\"Не использовать worktree\",\"restore_installed_restart_pending\":\"Worktree ещё работает. Чтобы завершить, выполните {{cmd}} вне папок worktree.\",\"undo_to_name\":\"Вернуться к {{name}}\",\"up_to_date_with_main\":\"синхронизирован с main\",\"verifying\":\"Проверка\",\"waiting_for_the_new_gateway_process_the_page_rel\":\"Страница перезагрузится, когда он вернётся.\",\"worktrees_created_under_a_previous_repository_na\":\"Создан под старым именем репозитория\",\"add_host\":\"Добавить хост\",\"add_host_failed\":\"Не удалось добавить хост\",\"api_key\":\"Ключ API\",\"api_key_removed\":\"Ключ API удалён\",\"api_key_saved\":\"Ключ сохранён.\",\"aws_profile\":\"Профиль AWS\",\"branches\":\"Ветки\",\"host_kind\":\"Тип хоста\",\"host_online\":\"В сети\",\"host_starting\":\"Запускается\",\"hosts\":\"Хосты\",\"hosts_unavailable\":\"Не удалось прочитать хосты\",\"no_aws_profiles\":\"Нет профилей AWS\",\"no_branch_matches\":\"Нет совпадений\",\"no_output_yet\":\"(вывода пока нет)\",\"no_pod_running\":\"Ни один pod не запущен.\",\"pod_sign_in\":\"Вход для pod’ов\",\"pods_on_host\":\"Pod’ы на {{host}}\",\"pods_on_this_computer\":\"Pod’ы на этом компьютере\",\"pr_state_draft\":\"черновик\",\"region\":\"Регион\",\"remove_host_desc\":\"Удалит машину и всё на ней. Не отменить.\",\"remove_host_failed\":\"Не удалось удалить хост\",\"remove_host_name\":\"Удалить хост {{name}}\",\"remove_key\":\"Удалить ключ\",\"replace_key\":\"Заменить ключ\",\"save\":\"Сохранить\",\"set_up\":\"Настроить\",\"sign_in_api_key\":\"Ключ API Kiro\",\"sign_in_failed\":\"Не удалось сохранить вход для pod’ов\",\"sign_in_help\":\"Kiro Crew хранит ключ; он больше не показывается.\",\"sign_in_host\":\"Вход этого компьютера\",\"sign_in_saved\":\"Вход для pod’ов сохранён\",\"sign_in_unavailable\":\"Не удалось прочитать вход для pod’ов\",\"size\":\"Размер\",\"stage_merged\":\"Слита\",\"stage_not_built\":\"Не собрана\",\"stage_ready\":\"Готова\",\"stage_ready_hint\":\"Собрано: запустите под\",\"stage_running\":\"Запущена\",\"stage_unhealthy\":\"Сбой\",\"start_pod\":\"Запустить pod\",\"this_computer\":\"Этот компьютер\",\"host_pods_one\":\"{{n}} pod\",\"host_pods_few\":\"{{n}} pod’а\",\"host_pods_many\":\"{{n}} pod’ов\",\"host_pods_other\":\"{{n}} pod’а\",\"sync_timed_out\":\"Время вышло через 30 мин\",\"prune_not_processed\":\"Не обработан\",\"logs_empty\":\"(пусто)\",\"notes\":\"Примечания\",\"pr_number_state\":\"#{{number}} {{state}}\",\"notes_count_one\":\"{{n}} примечание\",\"notes_count_few\":\"{{n}} примечания\",\"notes_count_many\":\"{{n}} примечаний\",\"notes_count_other\":\"{{n}} примечания\",\"host_cancelled\":\"Отменено\",\"host_failed\":\"Ошибка\",\"host_label\":\"Имя (необязательно)\",\"host_launch_started\":\"Запуск начат (~10 мин)\",\"host_limit_reached\":\"Лимит хостов достигнут. Сначала удалите один.\",\"host_needs_sign_in\":\"Ожидает вашего входа\",\"host_removed_when\":\"будет удалён {{when}}\",\"host_removing\":\"Удаление {{name}}\",\"host_stopped\":\"Остановлен\",\"hosts_need_newer\":\"Хостам нужен более новый Kiro Crew\",\"hosts_not_approved\":\"Одобрите новый доступ Dev Fleet в «Приложениях».\",\"lifetime_hours\":\"Срок жизни (часы)\",\"profile_registered\":\"Профиль {{name}} зарегистрирован\",\"profiles_cannot_list\":\"Нужен AWS CLI v2 для профилей\",\"profiles_unavailable\":\"Не удалось прочитать профили AWS\",\"region_placeholder\":\"Регион профиля\",\"register_profile_failed\":\"Не удалось зарегистрировать профиль\",\"remove_host\":\"Удалить машину\",\"sign_in_needs_newer\":\"Нужен более новый Kiro Crew\",\"sign_in_not_approved\":\"Одобрите новый доступ Dev Fleet в «Приложениях».\",\"step_connect\":\"Подключение\",\"step_preflight\":\"Проверка\",\"step_provision\":\"Подготовка\",\"step_signin\":\"Вход\",\"host_up_unsigned\":\"Работает, вход не выполнен\",\"host_sign_in_with_key\":\"Войти по ключу API\",\"pod_open_forward\":\"{{name}} открыт на {{host}} (ссылка на 2 ч)\",\"pod_starting_on_host\":\"Запуск {{name}} на {{host}} ({{commit}})\",\"pod_dirty_not_shipped\":\"Незакоммиченные изменения {{name}} не отправлены\",\"remote_phase\":\"На {{host}}: {{phase}}\",\"remote_failed\":\"Под не запустился.\",\"host_removing_state\":\"Удаляется\",\"host_removal_failed\":\"Удаление не удалось\",\"host_removal_retry\":\"попыток: {{n}}\",\"host_pods_of_max\":\"подов: {{n}} из {{max}}\",\"host_pod_limit\":\"Хост заполнен ({{n}} из {{max}} подов)\",\"remote_link_open\":\"Ссылка открыта, закроется {{when}}\",\"close_link\":\"Закрыть ссылку\",\"link_closed\":\"Ссылка на {{name}} закрыта\",\"host_not_ready_note\":\"{{host}} ещё не в сети.\",\"pods_limits_not_enforced\":\"Без лимитов для подов\",\"pods_unreadable\":\"Поды не прочитаны: {{reason}}\",\"host_pods_unknown\":\"поды неизвестны\",\"machine_name\":\"Имя машины\",\"machine_name_after\":\"Имя машины после {{prefix}}\",\"machine_name_rule\":\"После {{prefix}}, до {{max}} символов\",\"machine_name_none_fits\":\"Ни одно имя не подходит\",\"host_failed_note\":\"{{host}}: сбой. Удалите его в панели.\",\"pod_process_died\":\"Процесс завершился\",\"pod_process_died_hint\":\"Упал или убит. «Запустить pod» запустит снова.\",\"host_code_help\":\"Введите этот код на странице входа.\",\"host_code_open\":\"Открыть страницу входа\",\"host_code_new\":\"Показать новый код\",\"host_code_signed_in\":\"Уже выполнен вход.\",\"host_code_not_waiting\":\"Вход не ожидается.\",\"host_code_unreadable\":\"Код не получен.\",\"host_code_settings\":\"Настройки Remote Crew\",\"host_sign_in_legend\":\"Вход в Kiro\",\"host_sign_in_with_code\":\"Войти по коду\",\"host_sign_in_skip\":\"Оставить без входа\",\"no_aws_profiles_anywhere\":\"Нет профилей AWS. Сначала выполните aws configure.\",\"pod_state_unknown\":\"Состояние неизвестно\",\"pod_state_unknown_hint\":\"Поды не прочитаны\",\"sign_in_in_effect\":\"действует\",\"sign_in_key_works\":\"Работает\",\"sign_in_key_missing\":\"Ключа нет\",\"sign_in_host_works\":\"Работает\",\"sign_in_host_needs\":\"Нужны вход и предпросмотр\",\"new_pod_from_source\":\"Новый под из источника\",\"source_help\":\"Запускается на {{host}}.\",\"source_search\":\"Ветка, #PR или коммит\",\"source_choose\":\"Источник\",\"source_use_typed\":\"Использовать {{text}}\",\"source_group_channels\":\"Каналы\",\"source_group_insider\":\"Версии Insider\",\"source_group_stable\":\"Стабильные версии\",\"source_group_lts\":\"Версии LTS\",\"source_group_configured\":\"Настроенные каналы\",\"source_group_prs\":\"Открытые pull request\",\"source_group_branches\":\"Ветки\",\"source_main_sub\":\"последний коммит, {{commit}}\",\"source_nightly_sub\":\"main на {{commit}}, собран {{built}}\",\"source_newest\":\"последняя: {{version}}\",\"source_channel_pinned\":\"{{label}}: закреплённый коммит\",\"source_channel_empty\":\"версий нет\",\"source_channel_skipped\":\"Канал пропущен: {{reason}}\",\"source_owner_only_remote\":\"Только владелец (remote {{remote}})\",\"source_pr_by\":\"от {{author}}\",\"source_fork\":\"Форк\",\"source_fork_confirm\":\"Форк #{{number}} ({{author}}, {{commit}}) работает от вашего имени. Запустить.\",\"source_fork_no_head\":\"Не удалось прочитать головной коммит #{{number}}, запуск невозможен.\",\"source_more_rows\":\"Ещё {{n}}: введите для отбора\",\"source_older\":\"Старые: введите версию, напр. stable:0.9.0\",\"source_no_gh\":\"Войдите в gh, чтобы видеть PR\",\"source_reset_needed\":\"Под в Windows нельзя перезапустить. Обновление удалит его данные.\",\"source_reset_go\":\"Удалить данные и перезапустить\",\"source_list_failed\":\"Не удалось получить источники\",\"source_stop_after\":\"Остановиться после\",\"source_stop_worktree\":\"Только worktree\",\"source_stop_build\":\"Собрать, не запускать\",\"source_stop_start\":\"Собрать и запустить\",\"source_remote_builds\":\"{{host}} собирает его\",\"source_existing\":\"Обновляет {{name}}, только fast-forward\",\"source_build_note\":\"Не выпущенная сборка\",\"source_start\":\"Собрать и запустить\",\"source_build\":\"Собрать\",\"source_make_worktree\":\"Создать worktree\",\"source_update_rebuild\":\"Обновить и пересобрать\",\"source_start_failed\":\"Не удалось запустить\",\"source_steps\":\"Шаги\",\"source_job_head\":\"{{source}} на {{host}}\",\"source_step_resolve\":\"Найти коммит\",\"source_step_fetch\":\"Загрузить\",\"source_step_worktree\":\"Worktree\",\"source_step_build\":\"Сборка\",\"source_step_start\":\"Запустить под\",\"source_state_pending\":\"ожидает\",\"source_state_active\":\"выполняется\",\"source_state_done\":\"готово\",\"source_state_skipped\":\"пропущено\",\"source_state_failed\":\"ошибка\",\"source_done_up\":\"Под {{name}} запущен.\",\"source_done_stopped\":\"{{name}} готов, не запущен\",\"source_ended_ok\":\"{{name}} готов\",\"source_moved\":\"{{name}} сдвинут: {{at}} → {{now}}\",\"source_pull_rebuild\":\"Получить и пересобрать\",\"sign_in_host_login\":\"Вход Kiro Crew этого компьютера\",\"sign_in_reason_locked\":\"Заблокировано этой сборкой\",\"sign_in_reason_not_signed_in\":\"Войдите на этом компьютере\",\"sign_in_reason_no_lend\":\"Одобрите в «Приложениях»\",\"sign_in_reason_not_allowed\":\"Сохраните для включения\",\"sign_in_reason_unknown\":\"Не работает\",\"host_code_lapsed\":\"Код истёк\",\"host_code_left\":\"осталось {{n}} с\",\"host_code_ran_out\":\"Код истёк\",\"host_pod_key_sent\":\"ключ пода отправлен\",\"host_pods_signed_in_too\":\"Его поды тоже с входом\",\"host_pods_not_signed_in\":\"Его поды без входа\",\"pod_problem_locked\":\"Без входа: заблокировано этой сборкой\",\"pod_problem_not_allowed\":\"Без входа: выберите вход для подов\",\"pod_problem_no_lend_grant\":\"Без входа: одобрите в «Приложениях»\",\"pod_problem_no_host_gateway\":\"Без входа: перезапустите, когда Kiro Crew работает\",\"pod_problem_host_not_signed_in\":\"Без входа: войдите на этом компьютере\",\"sign_in_not_set_up\":\"Не настроено\",\"sign_in_old_host_on\":\"Не настроено: только с включённым предпросмотром.\",\"sign_in_old_host_off\":\"Не настроено: новые поды стартуют без входа.\",\"sign_in_open_apps\":\"Открыть Dev Fleet в «Приложениях»\",\"sign_in_recheck\":\"Проверить снова\",\"host_elapsed_min\":\"{{n}} мин\",\"host_state_step\":\"{{state}}: {{step}}, {{elapsed}}\",\"host_state_step_only\":\"{{state}}: {{step}}\",\"reason_details\":\"Подробности\",\"remote_row_clean\":\"ничего не осталось\",\"remote_row_commit\":\"отправлен {{commit}}\",\"remote_row_dirty\":\"незакоммиченное не отправлено\",\"remote_row_phase\":\"фаза: {{phase}}\",\"remote_stuck_job\":\"{{phase}} уже {{n}} мин; задание хоста остановлено.\",\"remote_stuck_phase\":\"{{phase}} уже {{n}} мин, без изменений.\",\"remote_stuck_title\":\"Под, возможно, завис\",\"pods_limits_tip\":\"Здесь нет systemd: лимиты памяти, CPU и задач не действуют, упавший под не поднимается.\",\"source_build_tip\":\"Показывает следующую версию и сборку из исходников, использует движок этого компьютера.\",\"host_removing_for\":\"Удаляется, {{n}} с\",\"remote_job_gone\":\"Задание хоста завершилось.\",\"remote_phase_timed_out\":\"Шаг превысил время.\",\"remote_job_stopped\":\"Задание хоста остановлено.\",\"already_running\":\"Уже запущен\",\"already_stopped\":\"Уже остановлен\",\"recorded_for_next_boot\":\"Оставлен запущенным; применится при следующем запуске\",\"already_gone\":\"Уже удалён\",\"provision_elsewhere\":\"Собирается в другом месте\",\"live_changed_elsewhere\":\"Изменено в другом месте\",\"add_host_billed\":\"Платная машина в вашем аккаунте\",\"host_count_of_max\":\"{{live}} из {{max}}\",\"removed_after_h\":\"удаляется через {{hours}} ч\",\"hours_short\":\"{{n}} ч\",\"host_options\":\"Параметры\",\"profile_new\":\"новый\",\"pod_reading\":\"Чтение\",\"pod_sign_in_host\":\"Вход хоста\",\"pod_sign_in_api_key\":\"API-ключ\",\"pod_sign_in_host_login\":\"Этот компьютер\",\"pod_sign_in_none\":\"Не выполнен вход\",\"host_nothing_created\":\"Ничего не создано\",\"host_forget\":\"Забыть\",\"host_forget_at\":\"Забыть {{when}}\",\"host_may_remain\":\"Это ещё может стоить денег.\",\"host_not_forgotten\":\"Не забыто\",\"host_removal_next\":\"следующая {{when}}\",\"checkout_set_label\":\"Выбрать checkout\",\"host_removing_note\":\"{{host}} удаляется.\",\"host_removal_failed_note\":\"Не удалось удалить {{host}}. Kiro Crew повторит.\",\"pod_host_removing\":\"Хост удаляется\",\"remote_sent\":\"Отправлено {{size}}, {{s}} с\",\"remote_sent_thin\":\"тонкий пакет\",\"remote_sent_whole\":\"целый пакет\",\"remote_sent_nothing\":\"Уже на хосте\",\"remote_sent_public\":\"Из публичного main\",\"remote_pack_whole\":\"Отправлено целиком: здесь нет объектов.\",\"change\":\"Изменить\",\"checkout_path\":\"Путь\",\"checkout_env_override\":\"KIROCREW_DEVFLEET_REPO важнее.\",\"checkout_own_risk\":\"Запускает Kiro Crew: Pull+Build пересоберёт его.\",\"fetch_bases_offer\":\"Загрузить и отправлять меньше\",\"fetch_bases_what\":\"{{n}} версий, ~{{mib}} МиБ\",\"fetch_bases_on\":\"Сначала загружать: да\",\"turn_off\":\"Выключить\",\"nothing_sent\":\"Ничего не отправлено\",\"sent_size\":\"Отправлено {{size}}\",\"rebuilding\":\"Пересборка\",\"new_machine\":\"Новая машина\",\"existing_machine\":\"Своя машина\",\"ssh_destination\":\"Адрес SSH\",\"ssh_destination_placeholder\":\"алиас или user@host\",\"ssh_port\":\"Порт\",\"can_run_pods\":\"Может запускать поды\",\"cannot_run_pods\":\"Не может запускать поды\",\"run_in_terminal\":\"Выполните в терминале\",\"copy\":\"Копировать\",\"key_not_checked_details\":\"Ваша настройка ssh не проверяет ключ этого хоста.\",\"not_ready\":\"Не готов\",\"detach_host_name\":\"Отключить {{name}}\",\"detach_keeps\":\"Отключение сохраняет машину и файлы.\",\"also_delete_pods_folder\":\"Удалить и папку подов\",\"detach\":\"Отключить\",\"host_detached\":\"{{name}} отключён\",\"host_other_app\":\"Подключён для другого приложения\",\"attach_user_tip\":\"Ожидание пользователя SSH\",\"pod_sign_in_differs_tip\":\"Для подов задано: {{mode}}\",\"key_remove_pending\":\"Ключ ждёт удаления\",\"key_acknowledge\":\"Разрешить получить ключ\",\"owner_must_read\":\"Это должен подтвердить владелец машины:\",\"provider\":\"Провайдер\",\"billed_for\":\"Оплата: {{what}}\",\"size_vcpu\":\"{{n}} vCPU\",\"size_gb\":\"{{n}} ГБ\",\"inferred_not_fetched\":\"Пока вы его не выберете, ничего не загружается и не меняется.\",\"not_fetched\":\"не загружено\",\"host_attached\":\"Машина подключена\",\"host_attached_no_pods\":\"Машина подключена, но пока не может запускать поды\",\"detach_stops_pods_one\":\"Её под там будет остановлен.\",\"detach_stops_pods_other\":\"Её {{count}} пода там будут остановлены.\",\"host_failed_still_bills\":\"Машина ещё работает и оплачивается, пока её не удалят\",\"host_not_listed\":\"Этого хоста сейчас нет в списке.\",\"detach_stops_pods_few\":\"Её {{count}} пода там будут остановлены.\",\"detach_stops_pods_many\":\"Её {{count}} подов там будут остановлены.\"},\"coreNotices\":{\"attach_notice\":\"Pod там работает от имени {{user}} и может читать и изменять файлы этого пользователя.\",\"attach_key_notice\":\"Pod там работает от имени {{user}}, может читать и изменять файлы этого пользователя и получает ключ Kiro API для pod.\"}}")
	},
	tr: {
		api: { "client": {
			"proxy_challenge_reload": "Erişim proxy'si reddetti. Bu sekmeyi yeniden yükleyin.",
			"server_temporarily_unavailable_http_status": "Sunucu kullanılamıyor (HTTP {{status}})"
		} },
		apps: {
			"backend": {
				"restart_exhausted_message_one": "Yeniden başlatma {{count}} kez başarısız. {{app}} uygulamasını kapatıp açın.",
				"restart_exhausted_message_other": "Yeniden başlatma {{count}} kez başarısız. {{app}} uygulamasını kapatıp açın.",
				"restart_exhausted_title": "{{app}} yeniden başlatılamıyor"
			},
			"devFleet": { "manifest": {
				"display_name": "Dev Fleet",
				"page_label": "Dev Fleet"
			} }
		},
		pages: /* @__PURE__ */ JSON.parse("{\"devFleetPage\":{\"applies_the_last_pull_build_the_dashboard_will_b\":\"Son Çek+Derle'yi uygular. Sayfa yeniden bağlanır.\",\"backend_unavailable\":\"Arka uç kullanılamıyor\",\"branch\":\"Dal:\",\"build_finished_restarting_gateway\":\"Derlendi. Yeniden başlatılıyor…\",\"build_pending\":\"derleme bekliyor\",\"build_pending_restart_gateway_to_apply_kirocrew\":\"Uygulamak için ağ geçidini yeniden başlatın\",\"building\":\"Derleniyor…\",\"built_but_pods_cannot_run_on_this_host_preview_i\":\"Derlendi; pod'lar burada çalışamaz\",\"cancel\":\"İptal\",\"cancel_staged_cutover\":\"Hazırlanan geçişi iptal et\",\"cancel_staged_cutover_2\":\"Hazırlanan geçiş iptal edilsin mi?\",\"cannot_remove_the_main_worktree\":\"Ana çalışma ağacı kaldırılamaz\",\"cannot_resolve_worktree_path_for_name\":\"{{name}} için yol yok\",\"close\":\"Kapat\",\"closed_has_unmerged_commits\":\"Kapalı, commit'ler main üzerinde değil\",\"closed_pr_not_on_main_hint\":\"Kapalı, birleştirilmemiş: kaldırma onu kalıcı olarak siler.\",\"collapse\":\"Daralt\",\"commits\":\"Commit'ler:\",\"commits_behind_main_2_one\":\"main dalının {{count}} commit gerisinde\",\"commits_behind_main_2_other\":\"main dalının {{count}} commit gerisinde\",\"confirm\":\"Onayla\",\"conflicts_aborted\":\"Çakışmalar — iptal edildi\",\"create_release_worktree\":\"En son kararlı çalışma ağacı\",\"created_recently\":\"yeni oluşturuldu\",\"current_step\":\"geçerli adım\",\"cutover_staged_run_cmd_to_finish_or_cancel\":\"`{{cmd}}` sonrası canlı olur ya da menüden iptal edin\",\"cutover_staged_run_the_restart_command_to_finish\":\"`{{cmd}}` sonrası canlı olur\",\"delete_anyway\":\"Yine de sil\",\"design_docs\":\"Tasarım belgeleri:\",\"dev_fleet\":\"Dev Fleet\",\"discard_untracked_files\":\"İzlenmeyen {{count}} dosyayı da siler: {{files}}\",\"discovery_error\":\"Keşif hatası\",\"disk\":\"Disk:\",\"disk_usage_unavailable\":\"Disk kullanımı bilgisi alınamıyor\",\"disk_worktrees\":\"Disk (çalışma ağaçları)\",\"dismiss\":\"Kapat\",\"dismiss_sync_status\":\"Eşitleme durumunu kapat\",\"empty_worktree_cannot_be_undone\":\"Boş. Geri alınamaz.\",\"expand\":\"Genişlet\",\"failed\":\"Başarısız\",\"failed_to_load_logs\":\"Günlükler yüklenemedi\",\"fetches_latest_main_and_replays_refused_if_dirty\":\"En son main üzerine yeniden uygular. Çakışmada durur.\",\"filter_worktrees\":\"Çalışma ağaçlarını filtrele…\",\"filter_worktrees_2\":\"Çalışma ağaçlarını filtrele\",\"finished\":\"Tamamlandı\",\"force_remove\":\"Zorla kaldır: {{name}}\",\"force_remove_confirm_desc_one\":\"{{count}} çalışma ağacındaki birleştirilmemiş işi kalıcı olarak siler.\",\"force_remove_confirm_desc_other\":\"{{count}} çalışma ağacındaki birleştirilmemiş işi kalıcı olarak siler.\",\"force_remove_confirm_title\":\"Çalışma ağaçları zorla kaldırılsın mı?\",\"force_remove_warning\":\"Kaldırma, birleştirilmemiş işi kalıcı olarak siler.\",\"gateway_did_not_come_back_within_60s_reload_the\":\"Ağ geçidi 60 sn içinde dönmedi. Sayfayı yeniden yükleyin.\",\"gateway_restarted_mid_sync_run_lost_check_git_st\":\"Ağ geçidi eşitleme sırasında yeniden başladı. Çek+Derle'yi yineleyin.\",\"git_status_failed\":\"git status başarısız oldu\",\"has_unmerged_work_removing_deletes_permanently\":\"Birleştirilmemiş iş var: kaldırma onu siler.\",\"hide_legacy_worktrees\":\"{{n}} eski çalışma ağacını gizle\",\"hide_logs\":\"Günlükleri gizle\",\"issues\":\"Sorunlar:\",\"keep_cutover\":\"Geçişi koru\",\"keeps_name_the_live_target_and_discards_the_stag\":\"“{{name}}” canlı kalır; “{{staged}}” geçişi bırakılır.\",\"keeps_the_live_checkout_the_live_target_and_disc\":\"{{staged}} için geçişi bırakır\",\"keeps_this_checkout_the_live_target_and_discards\":\"“{{staged}}” için geçişi bırakır\",\"kept\":\"Tutuldu\",\"kept_discard_untracked_hint\":\"Yalnızca geçici dosyalı bir satırı işaretlemek dosyalarını siler.\",\"kept_force_hint\":\"Zorlamak için işaretleyin: birleştirilmemiş işi siler.\",\"legacy_worktrees_hidden_show\":\"{{n}} eski çalışma ağacı gizli · Göster\",\"live\":\"canlı\",\"live_checkout_changed_to_name\":\"Artık canlı: “{{name}}”\",\"live_state_unknown\":\"Canlı durum bilgisi alınamıyor\",\"live_state_unknown_help\":\"Canlı çalışma kopyası bilinmiyor. Canlıya almadan önce sorun.\",\"live_unverified\":\"canlı?\",\"load_pod_logs\":\"Pod günlüklerini yükle\",\"loading\":\"Yükleniyor…\",\"log\":\"günlük ▴\",\"log_2\":\"günlük ▾\",\"main\":\"· main\",\"make_live\":\"Canlıya al\",\"make_live_failed\":\"Canlıya alma başarısız oldu\",\"make_name_live\":\"“{{name}}” canlıya alınsın mı?\",\"make_live_runs_path\":\"Sonraki başlatmada çalışan: {{path}}.\",\"marked_live_but_this_install_cant_confirm_it\":\"Paketli kurulum: doğrulanmadı\",\"more_actions\":\"Diğer eylemler\",\"no_candidates_found\":\"Aday bulunamadı.\",\"no_checkout_found\":\"{{productName}} çalışma kopyası bulunamadı\",\"no_commits_stale\":\"commit yok, eskimiş\",\"no_venv_ui_build_yet_provision_builds_this_workt\":\"Derlenmedi: Hazırla derler\",\"no_worktrees_found\":\"Çalışma ağacı bulunamadı\",\"nothing_selected\":\"Hiçbir şey seçilmedi\",\"nothing_to_prune\":\"Temizlenecek bir şey yok\",\"nothing_under_the_worktrees_root_yet\":\"Henüz çalışma ağacı yok\",\"open\":\"Aç\",\"orphan_pods_label\":\"Sahipsiz pod ana dizinleri: {{value}}\",\"parked_on_branch\":\"{{branch}} dalında bekletiliyor\",\"pending\":\"Bekliyor\",\"pod_cpu\":\"CPU: {{value}}\",\"pod_cpu_usage\":\"Pod CPU kullanımı\",\"pod_home_disk\":\"Pod ana dizini diski: {{value}}\",\"pod_home_size\":\"Pod ana dizini: {{value}}\",\"pod_homes_left_on_disk_with_no_live_pod\":\"Pod'u olmayan pod ana dizinleri\",\"pod_memory\":\"Bellek: {{value}}\",\"pod_memory_of_ceiling\":\"Kullanılan bellek / sınır\",\"pod_running_on\":\"Pod: çalıştığı yer:\",\"pod_start_failed\":\"Pod başlatılamadı\",\"pod_task_chip_one\":\"{{n}} görev\",\"pod_task_chip_other\":\"{{n}} görev\",\"pod_task_count\":\"Pod görevleri\",\"pod_tasks\":\"Görevler: {{value}}\",\"pod_up_name\":\"Pod çalışıyor: {{name}}\",\"pods_are_unavailable_on_this_host\":\"Pod'lar burada kullanılamıyor\",\"pr\":\"PR:\",\"pr_closed_but_branch_has_newer_commits\":\"Kapalı, daha yeni commit'ler var\",\"pr_closed_but_verification_unavailable_retry\":\"PR kapalı, doğrulanmadı: yeniden deneyin\",\"pr_closed_not_on_main\":\"PR kapatıldı — main üzerinde değil\",\"pr_closed_uncommitted_changes\":\"PR kapatıldı — commit edilmemiş değişiklikler var\",\"pr_merged\":\"PR birleştirildi\",\"pr_merged_but_new_commits_pushed_after_merge\":\"Birleştirildi, sonra yeni commit'ler geldi\",\"pr_merged_but_verification_unavailable_retry\":\"PR birleştirildi, doğrulanmadı: yeniden deneyin\",\"pr_merged_safe_to_remove_runs_git_worktree_remov\":\"PR birleştirildi: kaldırmak güvenli. Geri alınamaz.\",\"pr_merged_uncommitted_changes\":\"PR birleştirildi, commit edilmemiş değişiklikler var\",\"pr_open_or_unmerged_commits\":\"PR açık veya birleştirilmemiş commit'ler var\",\"pr_state_closed\":\"kapalı\",\"pr_state_merged\":\"birleştirildi\",\"pr_state_open\":\"açık\",\"protected_worktree\":\"Korumalı: main veya canlı\",\"provision\":\"Hazırla\",\"provision_failed\":\"Hazırlama başarısız\",\"provision_failed_exit_code\":\"Hazırlama başarısız (çıkış kodu {{code}})\",\"provision_failed_status\":\"Hazırlama başarısız ({{status}})\",\"provision_failed_to_start\":\"Hazırlama başlatılamadı\",\"provision_polling_timed_out_check_pod_logs\":\"Hazırlama zaman aşımına uğradı. Pod günlüklerine bakın.\",\"provision_timed_out\":\"Hazırlama zaman aşımına uğradı\",\"provisioned\":\"Hazırlandı\",\"provisioning\":\"Hazırlanıyor\",\"prune_complete\":\"Budama tamamlandı\",\"prune_failed_count_one\":\"Budama: {{count}} başarısız\",\"prune_failed_count_other\":\"Budama: {{count}} başarısız\",\"prune_failed_to_start\":\"Budama başlatılamadı\",\"prune_merged\":\"Birleştirilenleri buda\",\"prune_preview_failed\":\"Budama önizlemesi başarısız\",\"prune_worktrees\":\"Çalışma ağaçlarını buda\",\"pruned_worktrees_one\":\"{{count}} çalışma ağacı budandı\",\"pruned_worktrees_other\":\"{{count}} çalışma ağacı budandı\",\"pruned_worktrees_some_failed_one\":\"{{count}} çalışma ağacı budandı ({{failed}} başarısız)\",\"pruned_worktrees_some_failed_other\":\"{{count}} çalışma ağacı budandı ({{failed}} başarısız)\",\"pruning_worktrees\":\"Çalışma ağaçları budanıyor\",\"pull_build_2\":\"Çek+Derle\",\"pull_build_failed\":\"Çek+Derle başarısız\",\"pull_build_failed_exit_code_detail\":\"Çek+Derle başarısız (çıkış kodu {{code}}): {{detail}}\",\"pull_build_failed_to_start\":\"Çek+Derle başlatılamadı\",\"pull_build_main\":\"main için Çek + Derle\",\"pulls_main_and_rebuilds_6_min_does_not_restart\":\"main'i çeker ve yeniden derler (~6 dk). Yeniden başlatmaz.\",\"pulls_main_rebuilds_then_restarts_keep_page_open\":\"main'i çeker, yeniden derler (~6 dk), sonra yeniden başlatır.\",\"purpose\":\"Amaç:\",\"qa_pod_is_running_but_failing_its_health_check\":\"Çalışıyor, sağlık denetimi başarısız\",\"qa_pod_is_running_click_open_to_use_it\":\"Çalışıyor: kullanmak için Aç\",\"qa_video\":\"QA + video\",\"rebase\":\"Rebase\",\"rebase_conflicts\":\"Rebase çakışmaları\",\"rebase_failed\":\"Rebase başarısız\",\"rebase_name\":\"“{{name}}” için rebase yapılsın mı?\",\"rebase_onto_main\":\"Temel dala rebase yap\",\"rebased_head\":\"Rebase yapıldı (HEAD {{head}})\",\"refresh\":\"Yenile\",\"refresh_fleet\":\"Filoyu yenile\",\"remove\":\"Kaldır\",\"remove_closed_pr\":\"Kaldır (kapalı PR)\",\"remove_name\":\"“{{name}}” kaldırılsın mı?\",\"remove_selected\":\"Seçilenleri kaldır\",\"removed\":\"Kaldırıldı\",\"removed_name\":\"{{name}} kaldırıldı\",\"removes_worktrees_and_stops_pods_cannot_be_undon\":\"Çalışma ağaçlarını kalıcı olarak kaldırır, pod'ları durdurur.\",\"removing\":\"Kaldırılıyor\",\"repoint_the_live_gateway_at_this_worktree_restar\":\"Canlı ağ geçidini buradan çalıştır (yeniden başlatır)\",\"repoint_the_live_gateway_back_at_main_restarts_t\":\"Canlı ağ geçidini main'den çalıştır (yeniden başlatır)\",\"restart\":\"Yeniden başlat\",\"restart_failed\":\"Yeniden başlatma başarısız\",\"restart_waits_for_removal\":\"Bir kaldırma sürüyor. Sonra yeniden deneyin.\",\"restart_gateway\":\"Ağ geçidini yeniden başlat\",\"restart_gateway_2\":\"Ağ geçidi yeniden başlatılsın mı?\",\"restart_gateway_to_apply_the_new_build\":\"uygulamak için yeniden başlatın\",\"restart_pending\":\"Yeniden başlatma bekliyor\",\"restart_pod\":\"Pod'u yeniden başlat\",\"restarted_name\":\"{{name}} yeniden başlatıldı\",\"restarting_completes_the_pending_cutover_boots\":\"Geçerli kopyada değil, “{{staged}}” üzerinde yeniden başlar.\",\"restarting_reconnecting\":\"Yeniden başlatılıyor — yeniden bağlanılıyor…\",\"rows_count_one\":\"{{n}} satır\",\"rows_count_other\":\"{{n}} satır\",\"rows_filtered_count_one\":\"{{shown}} / {{n}} satır\",\"rows_filtered_count_other\":\"{{shown}} / {{n}} satır\",\"scanning_merged\":\"Birleştirilenler taranıyor…\",\"select\":\"Seç: {{name}}\",\"sort_behind\":\"Sırala: geride\",\"sort_name\":\"Sırala: ad\",\"sort_recent\":\"Sırala: en yeni\",\"sort_status\":\"Sırala: durum\",\"sort_worktrees\":\"Çalışma ağaçlarını sırala\",\"stages_name_as_the_live_target_to_finish_the_undo\":\"`{{cmd}}` çalıştırınca “{{name}}” kullanılır.\",\"stages_the_code_behind_the_live_dashboard_manual\":\"`{{cmd}}` çalıştırınca canlı olur. Derlenmiş çalışma ağacı gerekir.\",\"start\":\"Başlat\",\"starting\":\"başlatılıyor…\",\"starting_pod_for_name_can_take_1_min\":\"{{name}} başlatılıyor… (~1 dk)\",\"stop_pod\":\"Pod'u durdur\",\"stopped_name\":\"{{name}} durduruldu\",\"stopping_pod\":\"Pod durduruluyor\",\"swaps_the_code_behind_the_live_dashboard_to_this\":\"Ağ geçidini bu çalışma ağacında yeniden başlatır. Derleme gerekir.\",\"switches_the_live_dashboard_back_to_name_and_restarts\":\"Ağ geçidini “{{name}}” üzerinde yeniden başlatır.\",\"sync_progress\":\"Eşitleme ilerlemesi\",\"synced\":\"Eşitlendi\",\"synced_restart_gateway_to_apply_the_new_build\":\"Eşitlendi. Uygulamak için yeniden başlatın.\",\"syncing\":\"Eşitleniyor\",\"the_live_gateway_on_this_port_runs_from_this_che\":\"Canlı ağ geçidi buradan çalışıyor\",\"the_primary_checkout_is_on_branch_not_base\":\"{{base}} değil, {{branch}} dalında: Çek+Derle reddedildi\",\"the_primary_checkout_this_fleet_is_discovered_fr\":\"Ana çalışma kopyası\",\"tickets\":\"Kayıtlar:\",\"toggle_log\":\"Günlüğü aç/kapat\",\"toggle_provision_log\":\"Hazırlama günlüğünü aç/kapat\",\"token_mint_failed\":\"Belirteç oluşturulamadı\",\"total_disk_used_by_running_pod_homes\":\"Pod ana dizinlerinin disk kullanımı\",\"uncommitted_changes\":\"commit edilmemiş değişiklikler\",\"undo_make_live_failed\":\"Pano geri geçirilemedi\",\"restore_installed_build\":\"Kurulu build'e geri dön\",\"live_target_pinned_notice\":\"Pano kurulu build'den değil, bir worktree'den çalışıyor.\",\"restore_installed_build_confirm_restart\":\"Panoyu kurulu build ile yeniden başlatır. Worktree'lerin korunur.\",\"restore_installed_build_confirm_clear\":\"“Canlıya al” hazırlandı ama hiç çalışmadı; hiçbir şey yeniden başlamaz.\",\"restore_installed_build_confirm_manual\":\"Bitirmek için worktree klasörleri dışında bir terminalde {{cmd}} çalıştır.\",\"restore_installed_build_failed\":\"Kurulu build geri yüklenemedi\",\"restore_installed_build_stop_worktree\":\"Worktree'yi kullanmayı bırak\",\"restore_installed_restart_pending\":\"Worktree hâlâ çalışıyor. Bitirmek için worktree'lerin dışında {{cmd}} çalıştır.\",\"undo_to_name\":\"Geri geç: {{name}}\",\"up_to_date_with_main\":\"main ile güncel\",\"verifying\":\"Doğrulanıyor\",\"waiting_for_the_new_gateway_process_the_page_rel\":\"Geri gelince sayfa yeniden yüklenir.\",\"worktrees_created_under_a_previous_repository_na\":\"Eski bir depo adıyla oluşturuldu\",\"add_host\":\"Ana makine ekle\",\"add_host_failed\":\"Ana makine eklenemedi\",\"api_key\":\"API anahtarı\",\"api_key_removed\":\"API anahtarı kaldırıldı\",\"api_key_saved\":\"Bir anahtar kayıtlı.\",\"aws_profile\":\"AWS profili\",\"branches\":\"Dallar\",\"host_kind\":\"Ana makine türü\",\"host_online\":\"Çevrimiçi\",\"host_starting\":\"Başlatılıyor\",\"hosts\":\"Ana makineler\",\"hosts_unavailable\":\"Ana makineler okunamadı\",\"no_aws_profiles\":\"Kayıtlı AWS profili yok\",\"no_branch_matches\":\"Eşleşme yok\",\"no_output_yet\":\"(henüz çıktı yok)\",\"no_pod_running\":\"Çalışan pod yok.\",\"pod_sign_in\":\"Pod oturumu\",\"pods_on_host\":\"{{host}} üzerindeki pod'lar\",\"pods_on_this_computer\":\"Bu bilgisayardaki pod'lar\",\"pr_state_draft\":\"taslak\",\"region\":\"Bölge\",\"remove_host_desc\":\"Makineyi ve üzerindeki her şeyi siler. Geri alınamaz.\",\"remove_host_failed\":\"Ana makine kaldırılamadı\",\"remove_host_name\":\"Ana makineyi kaldır: {{name}}\",\"remove_key\":\"Anahtarı kaldır\",\"replace_key\":\"Anahtarı değiştir\",\"save\":\"Kaydet\",\"set_up\":\"Kur\",\"sign_in_api_key\":\"Kiro API anahtarı\",\"sign_in_failed\":\"Pod oturumu kaydedilemedi\",\"sign_in_help\":\"Anahtar saklanır ve bir daha gösterilmez.\",\"sign_in_host\":\"Bu bilgisayarın oturumu\",\"sign_in_saved\":\"Pod oturumu kaydedildi\",\"sign_in_unavailable\":\"Pod oturumu okunamadı\",\"size\":\"Boyut\",\"stage_merged\":\"Birleştirildi\",\"stage_not_built\":\"Derlenmedi\",\"stage_ready\":\"Hazır\",\"stage_ready_hint\":\"Derlendi: bir pod başlatın\",\"stage_running\":\"Çalışıyor\",\"stage_unhealthy\":\"Sağlıksız\",\"start_pod\":\"Pod başlat\",\"this_computer\":\"Bu bilgisayar\",\"host_pods_one\":\"{{n}} pod\",\"host_pods_other\":\"{{n}} pod\",\"sync_timed_out\":\"30 dk sonra zaman aşımı\",\"prune_not_processed\":\"İşlenmedi\",\"logs_empty\":\"(boş)\",\"notes\":\"Notlar\",\"pr_number_state\":\"#{{number}} {{state}}\",\"notes_count_one\":\"{{n}} not\",\"notes_count_other\":\"{{n}} not\",\"host_cancelled\":\"İptal edildi\",\"host_failed\":\"Başarısız\",\"host_label\":\"Ad (isteğe bağlı)\",\"host_launch_started\":\"Başlatma başladı (~10 dk)\",\"host_limit_reached\":\"Ana makine sınırına ulaşıldı. Önce birini kaldırın.\",\"host_needs_sign_in\":\"Oturum açmanız bekleniyor\",\"host_removed_when\":\"kaldırıldı: {{when}}\",\"host_removing\":\"{{name}} kaldırılıyor\",\"host_stopped\":\"Durduruldu\",\"hosts_need_newer\":\"Ana makineler için daha yeni Kiro Crew gerekir\",\"hosts_not_approved\":\"Dev Fleet'in yeni erişimini Apps içinde onaylayın.\",\"lifetime_hours\":\"Ömür (saat)\",\"profile_registered\":\"Profil kaydedildi: {{name}}\",\"profiles_cannot_list\":\"Profilleri listelemek için AWS CLI v2 gerekir\",\"profiles_unavailable\":\"AWS profilleri okunamadı\",\"region_placeholder\":\"Profilin bölgesi\",\"register_profile_failed\":\"Profil kaydedilemedi\",\"remove_host\":\"Makineyi sil\",\"sign_in_needs_newer\":\"Daha yeni Kiro Crew gerekir\",\"sign_in_not_approved\":\"Dev Fleet'in yeni erişimini Apps içinde onaylayın.\",\"step_connect\":\"Bağlanıyor\",\"step_preflight\":\"Denetleniyor\",\"step_provision\":\"Hazırlanıyor\",\"step_signin\":\"Oturum açılıyor\",\"host_up_unsigned\":\"Açık, oturum açılmadı\",\"host_sign_in_with_key\":\"API anahtarıyla oturum aç\",\"pod_open_forward\":\"{{name}}, {{host}} üzerinde açıldı (2 sa bağlantı)\",\"pod_starting_on_host\":\"{{name}}, {{host}} üzerinde başlatılıyor ({{commit}})\",\"pod_dirty_not_shipped\":\"{{name}} içindeki commit edilmemiş değişiklikler gönderilmedi\",\"remote_phase\":\"{{host}} üzerinde: {{phase}}\",\"remote_failed\":\"Pod başlamadı.\",\"host_removing_state\":\"Kaldırılıyor\",\"host_removal_failed\":\"Kaldırma başarısız\",\"host_removal_retry\":\"deneme: {{n}}\",\"host_pods_of_max\":\"{{n}} / {{max}} pod\",\"host_pod_limit\":\"Ana makine dolu ({{n}} / {{max}} pod)\",\"remote_link_open\":\"Bağlantı açık, kapanış: {{when}}\",\"close_link\":\"Bağlantıyı kapat\",\"link_closed\":\"{{name}} bağlantısı kapatıldı\",\"host_not_ready_note\":\"{{host}} henüz çevrimiçi değil.\",\"pods_limits_not_enforced\":\"Pod sınırı yok\",\"pods_unreadable\":\"Pod'lar okunamadı: {{reason}}\",\"host_pods_unknown\":\"pod'lar bilinmiyor\",\"machine_name\":\"Makine adı\",\"machine_name_after\":\"{{prefix}} sonrası makine adı\",\"machine_name_rule\":\"{{prefix}} sonrası, en çok {{max}} karakter\",\"machine_name_none_fits\":\"Bu hatta uyan ad yok\",\"host_failed_note\":\"{{host}} başarısız. Kenar çubuğundan kaldırın.\",\"pod_process_died\":\"Süreç sonlandı\",\"pod_process_died_hint\":\"Çöktü veya sonlandırıldı. Pod başlat onu yeniden başlatır.\",\"host_code_help\":\"Bu kodu oturum açma sayfasına girin.\",\"host_code_open\":\"Oturum açma sayfasını aç\",\"host_code_new\":\"Yeni kod göster\",\"host_code_signed_in\":\"Zaten oturum açıldı.\",\"host_code_not_waiting\":\"Bekleyen oturum açma yok.\",\"host_code_unreadable\":\"Kod gelmedi.\",\"host_code_settings\":\"Remote Crew ayarları\",\"host_sign_in_legend\":\"Kiro'da oturum açın\",\"host_sign_in_with_code\":\"Kodla oturum aç\",\"host_sign_in_skip\":\"Oturumsuz bırak\",\"no_aws_profiles_anywhere\":\"AWS profili yok. Önce aws configure çalıştırın.\",\"pod_state_unknown\":\"Durum bilinmiyor\",\"pod_state_unknown_hint\":\"Pod'lar okunamadı\",\"sign_in_in_effect\":\"etkin\",\"sign_in_key_works\":\"Çalışıyor\",\"sign_in_key_missing\":\"Kayıtlı anahtar yok\",\"sign_in_host_works\":\"Çalışıyor\",\"sign_in_host_needs\":\"Oturum açma ve önizleme gerekir\",\"new_pod_from_source\":\"Kaynaktan yeni pod\",\"source_help\":\"{{host}} üzerinde başlar.\",\"source_search\":\"Dal, #PR veya commit\",\"source_choose\":\"Kaynak\",\"source_use_typed\":\"Kullan: {{text}}\",\"source_group_channels\":\"Kanallar\",\"source_group_insider\":\"Insider sürümleri\",\"source_group_stable\":\"Kararlı sürümler\",\"source_group_lts\":\"LTS sürümleri\",\"source_group_configured\":\"Yapılandırılmış kanallar\",\"source_group_prs\":\"Açık pull request'ler\",\"source_group_branches\":\"Dallar\",\"source_main_sub\":\"en yeni commit, {{commit}}\",\"source_nightly_sub\":\"{{commit}} konumundaki main, derleme {{built}}\",\"source_newest\":\"en yeni: {{version}}\",\"source_channel_pinned\":\"{{label}}: sabit commit\",\"source_channel_empty\":\"listelenen sürüm yok\",\"source_channel_skipped\":\"Kanal atlandı: {{reason}}\",\"source_owner_only_remote\":\"Yalnızca sahip (uzak {{remote}})\",\"source_pr_by\":\"yazan: {{author}}\",\"source_fork\":\"Fork\",\"source_fork_confirm\":\"Fork #{{number}} ({{author}}, {{commit}}) adınıza çalışır. Yine de başlatın.\",\"source_fork_no_head\":\"#{{number}} için head commit okunamadı, bu yüzden başlatılamaz.\",\"source_more_rows\":\"{{n}} tane daha: daraltmak için yazın\",\"source_older\":\"Daha eski: bir sürüm yazın, ör. stable:0.9.0\",\"source_no_gh\":\"Pull request'leri listelemek için gh'de oturum açın\",\"source_reset_needed\":\"Windows pod'u yeniden başlatılamaz. Güncelleme verilerini siler.\",\"source_reset_go\":\"Verilerini sil ve yeniden başlat\",\"source_list_failed\":\"Kaynaklar listelenemedi\",\"source_stop_after\":\"Şundan sonra dur\",\"source_stop_worktree\":\"Yalnızca çalışma ağacı\",\"source_stop_build\":\"Derle, başlatma\",\"source_stop_start\":\"Derle ve başlat\",\"source_remote_builds\":\"{{host}} derler\",\"source_existing\":\"{{name}} güncellenir, yalnızca fast-forward\",\"source_build_note\":\"Yayımlanan derleme değil\",\"source_start\":\"Derle ve başlat\",\"source_build\":\"Derle\",\"source_make_worktree\":\"Çalışma ağacını oluştur\",\"source_update_rebuild\":\"Güncelle ve yeniden derle\",\"source_start_failed\":\"Başlatılamadı\",\"source_steps\":\"Adımlar\",\"source_job_head\":\"{{source}}, {{host}} üzerinde\",\"source_step_resolve\":\"Commit'i bul\",\"source_step_fetch\":\"Getir\",\"source_step_worktree\":\"Çalışma ağacı\",\"source_step_build\":\"Derle\",\"source_step_start\":\"Pod'u başlat\",\"source_state_pending\":\"bekliyor\",\"source_state_active\":\"çalışıyor\",\"source_state_done\":\"bitti\",\"source_state_skipped\":\"atlandı\",\"source_state_failed\":\"başarısız\",\"source_done_up\":\"Pod {{name}} çalışıyor.\",\"source_done_stopped\":\"{{name}} hazır, başlatılmadı\",\"source_ended_ok\":\"{{name}} hazır\",\"source_moved\":\"{{name}} değişti: {{at}} → {{now}}\",\"source_pull_rebuild\":\"Çek ve yeniden derle\",\"sign_in_host_login\":\"Bu bilgisayarın Kiro Crew oturumu\",\"sign_in_reason_locked\":\"Bu derleme kilitliyor\",\"sign_in_reason_not_signed_in\":\"Bu bilgisayarda oturum açın\",\"sign_in_reason_no_lend\":\"Apps içinde onaylayın\",\"sign_in_reason_not_allowed\":\"Açmak için kaydedin\",\"sign_in_reason_unknown\":\"Çalışmıyor\",\"host_code_lapsed\":\"Kodun süresi doldu\",\"host_code_left\":\"{{n}} sn kaldı\",\"host_code_ran_out\":\"Kodun süresi doldu\",\"host_pod_key_sent\":\"pod anahtarı gönderildi\",\"host_pods_signed_in_too\":\"Üzerindeki pod'lar da oturum açtı\",\"host_pods_not_signed_in\":\"Üzerindeki pod'lar oturum açmadı\",\"pod_problem_locked\":\"Oturum kapalı: bu derleme kilitliyor\",\"pod_problem_not_allowed\":\"Oturum kapalı: bir pod oturumu seçin\",\"pod_problem_no_lend_grant\":\"Oturum kapalı: Apps içinde onaylayın\",\"pod_problem_no_host_gateway\":\"Oturum kapalı: Kiro Crew çalışınca yeniden başlatın\",\"pod_problem_host_not_signed_in\":\"Oturum kapalı: bu bilgisayarda oturum açın\",\"sign_in_not_set_up\":\"Kurulmadı\",\"sign_in_old_host_on\":\"Kurulmadı: yalnızca önizleme açıkken çalışır.\",\"sign_in_old_host_off\":\"Kurulmadı: pod'lar oturumsuz başlar.\",\"sign_in_open_apps\":\"Dev Fleet'i Apps içinde aç\",\"sign_in_recheck\":\"Yeniden denetle\",\"host_elapsed_min\":\"{{n}} dk\",\"host_state_step\":\"{{state}}: {{step}}, {{elapsed}}\",\"host_state_step_only\":\"{{state}}: {{step}}\",\"reason_details\":\"Ayrıntılar\",\"remote_row_clean\":\"geride bir şey kalmadı\",\"remote_row_commit\":\"gönderilen: {{commit}}\",\"remote_row_dirty\":\"commit edilmemişler gönderilmedi\",\"remote_row_phase\":\"aşama: {{phase}}\",\"remote_stuck_job\":\"{{n}} dk boyunca {{phase}}; ana makine işi durdu.\",\"remote_stuck_phase\":\"{{n}} dk boyunca {{phase}}, değişiklik yok.\",\"remote_stuck_title\":\"Pod takılmış olabilir\",\"pods_limits_tip\":\"Burada systemd yok: bellek, CPU ve görev sınırları kapalı ve çöken pod kapalı kalır.\",\"source_build_tip\":\"Sonraki sürümü ve bir kaynak derlemesini bildirir; bu bilgisayarın motorunu kullanır.\",\"host_removing_for\":\"Kaldırılıyor, {{n}} sn\",\"remote_job_gone\":\"Ana makine işi bitti.\",\"remote_phase_timed_out\":\"Adım zaman aşımına uğradı.\",\"remote_job_stopped\":\"Ana makine işi durdu.\",\"already_running\":\"Zaten çalışıyor\",\"already_stopped\":\"Zaten durmuş\",\"recorded_for_next_boot\":\"Çalışmaya devam ediyor; bir sonraki başlatmada geçerli\",\"already_gone\":\"Zaten kaldırılmış\",\"provision_elsewhere\":\"Başka yerde derleniyor\",\"live_changed_elsewhere\":\"Başka yerde değişti\",\"add_host_billed\":\"Hesabınızda ücretli makine\",\"host_count_of_max\":\"{{live}} / {{max}}\",\"removed_after_h\":\"{{hours}} sa sonra kaldırılır\",\"hours_short\":\"{{n}} sa\",\"host_options\":\"Seçenekler\",\"profile_new\":\"yeni\",\"pod_reading\":\"Okunuyor\",\"pod_sign_in_host\":\"Ana makine oturumu\",\"pod_sign_in_api_key\":\"API anahtarı\",\"pod_sign_in_host_login\":\"Bu bilgisayar\",\"pod_sign_in_none\":\"Oturum kapalı\",\"host_nothing_created\":\"Hiçbir şey oluşturulmadı\",\"host_forget\":\"Unut\",\"host_forget_at\":\"Unut: {{when}}\",\"host_may_remain\":\"Bunlar hâlâ ücret doğurabilir.\",\"host_not_forgotten\":\"Unutulmadı\",\"host_removal_next\":\"sonraki: {{when}}\",\"checkout_set_label\":\"Çalışma kopyasını seçin\",\"host_removing_note\":\"{{host}} kaldırılıyor.\",\"host_removal_failed_note\":\"{{host}} kaldırılamadı; yeniden denenecek.\",\"pod_host_removing\":\"Ana makine kaldırılıyor\",\"remote_sent\":\"{{size}} gönderildi, {{s}} sn\",\"remote_sent_thin\":\"ince paket\",\"remote_sent_whole\":\"tam paket\",\"remote_sent_nothing\":\"Zaten ana makinede\",\"remote_sent_public\":\"Herkese açık main'den\",\"remote_pack_whole\":\"Tam gönderildi: burada nesneler eksik.\",\"change\":\"Değiştir\",\"checkout_path\":\"Yol\",\"checkout_env_override\":\"KIROCREW_DEVFLEET_REPO bunu geçersiz kılar.\",\"checkout_own_risk\":\"Kiro Crew'u çalıştırır: oradaki Çek+Derle onu yeniden derler.\",\"fetch_bases_offer\":\"Getir, sonraki sefer daha az gönder\",\"fetch_bases_what\":\"{{n}} sürüm, ~{{mib}} MiB\",\"fetch_bases_on\":\"Önce getir: açık\",\"turn_off\":\"Kapat\",\"nothing_sent\":\"Hiçbir şey gönderilmedi\",\"sent_size\":\"{{size}} gönderildi\",\"rebuilding\":\"Yeniden derleniyor\",\"new_machine\":\"Yeni makine\",\"existing_machine\":\"Mevcut makine\",\"ssh_destination\":\"SSH hedefi\",\"ssh_destination_placeholder\":\"takma ad veya user@host\",\"ssh_port\":\"Port\",\"can_run_pods\":\"Pod çalıştırabilir\",\"cannot_run_pods\":\"Pod çalıştıramaz\",\"run_in_terminal\":\"Terminalinizde çalıştırın\",\"copy\":\"Kopyala\",\"key_not_checked_details\":\"ssh yapılandırmanız bu ana makinenin anahtarını denetlemiyor.\",\"not_ready\":\"Hazır değil\",\"detach_host_name\":\"Ayır: {{name}}\",\"detach_keeps\":\"Makine ve dosyaları kalır.\",\"also_delete_pods_folder\":\"Ana makinedeki pod klasörünü de sil\",\"detach\":\"Ayır\",\"host_detached\":\"{{name}} ayrıldı\",\"host_other_app\":\"Başka bir uygulama için bağlı\",\"attach_user_tip\":\"SSH kullanıcısı bekleniyor\",\"pod_sign_in_differs_tip\":\"Pod'lar şuna ayarlı: {{mode}}\",\"key_remove_pending\":\"Anahtar kaldırma bekliyor\",\"key_acknowledge\":\"Anahtarı almasına izin ver\",\"owner_must_read\":\"Makinenin sahibi onaylamalı:\",\"provider\":\"Sağlayıcı\",\"billed_for\":\"Ücretlendirilen: {{what}}\",\"size_vcpu\":\"{{n}} vCPU\",\"size_gb\":\"{{n}} GB\",\"inferred_not_fetched\":\"Siz seçene kadar hiçbir şey alınmaz veya değiştirilmez.\",\"not_fetched\":\"alınmadı\",\"host_attached\":\"Makine bağlandı\",\"host_attached_no_pods\":\"Makine bağlandı ama henüz pod çalıştıramıyor\",\"detach_stops_pods_one\":\"Oradaki pod'u durdurulur.\",\"detach_stops_pods_other\":\"Oradaki {{count}} pod'u durdurulur.\",\"host_failed_still_bills\":\"Makine kaldırılana kadar çalışıyor ve ücret yazıyor\",\"host_not_listed\":\"Bu host şu anda listede yok.\"},\"coreNotices\":{\"attach_notice\":\"Oradaki bir pod {{user}} olarak çalışır ve bu kullanıcının dosyalarını okuyup değiştirebilir.\",\"attach_key_notice\":\"Oradaki bir pod {{user}} olarak çalışır, bu kullanıcının dosyalarını okuyup değiştirebilir ve pod'ların Kiro API anahtarını alır.\"}}")
	},
	"zh-CN": {
		api: { "client": {
			"proxy_challenge_reload": "访问代理拒绝了请求。请重新加载此标签页。",
			"server_temporarily_unavailable_http_status": "服务器不可用（HTTP {{status}}）"
		} },
		apps: {
			"backend": {
				"restart_exhausted_message_other": "重启失败 {{count}} 次。请关闭再打开 {{app}}。",
				"restart_exhausted_title": "{{app}} 始终无法重启"
			},
			"devFleet": { "manifest": {
				"display_name": "Dev Fleet",
				"page_label": "Dev Fleet"
			} }
		},
		pages: /* @__PURE__ */ JSON.parse("{\"devFleetPage\":{\"applies_the_last_pull_build_the_dashboard_will_b\":\"应用上次拉取+构建。页面会重连。\",\"backend_unavailable\":\"后端不可用\",\"branch\":\"分支：\",\"build_finished_restarting_gateway\":\"已构建。正在重启…\",\"build_pending\":\"待构建\",\"build_pending_restart_gateway_to_apply_kirocrew\":\"重启网关以生效\",\"building\":\"正在构建…\",\"built_but_pods_cannot_run_on_this_host_preview_i\":\"已构建；此处无法运行 pod\",\"cancel\":\"取消\",\"cancel_staged_cutover\":\"取消已暂存的切换\",\"cancel_staged_cutover_2\":\"取消已暂存的切换？\",\"cannot_remove_the_main_worktree\":\"无法移除主工作树\",\"cannot_resolve_worktree_path_for_name\":\"{{name}} 无路径\",\"close\":\"关闭\",\"closed_has_unmerged_commits\":\"已关闭，提交不在 main 上\",\"closed_pr_not_on_main_hint\":\"已关闭、未合并：移除将永久删除。\",\"collapse\":\"折叠\",\"commits\":\"提交：\",\"commits_behind_main_2_other\":\"落后 main {{count}} 个提交\",\"confirm\":\"确认\",\"conflicts_aborted\":\"有冲突 — 已中止\",\"create_release_worktree\":\"最新稳定版工作树\",\"created_recently\":\"最近创建\",\"current_step\":\"当前步骤\",\"cutover_staged_run_cmd_to_finish_or_cancel\":\"`{{cmd}}` 后上线，或在菜单中取消\",\"cutover_staged_run_the_restart_command_to_finish\":\"`{{cmd}}` 后上线\",\"delete_anyway\":\"仍然删除\",\"design_docs\":\"设计文档：\",\"dev_fleet\":\"开发机群\",\"discard_untracked_files\":\"同时删除 {{count}} 个未跟踪文件：{{files}}\",\"discovery_error\":\"发现错误\",\"disk\":\"磁盘：\",\"disk_usage_unavailable\":\"磁盘用量不可用\",\"disk_worktrees\":\"磁盘（工作树）\",\"dismiss\":\"忽略\",\"dismiss_sync_status\":\"忽略同步状态\",\"empty_worktree_cannot_be_undone\":\"空。无法撤销。\",\"expand\":\"展开\",\"failed\":\"失败\",\"failed_to_load_logs\":\"加载日志失败\",\"fetches_latest_main_and_replays_refused_if_dirty\":\"重放到最新 main。冲突时中止。\",\"filter_worktrees\":\"筛选工作树…\",\"filter_worktrees_2\":\"筛选工作树\",\"finished\":\"已完成\",\"force_remove\":\"强制移除 {{name}}\",\"force_remove_confirm_desc_other\":\"删除 {{count}} 个工作树中未合并的改动。无法撤销。\",\"force_remove_confirm_title\":\"强制移除工作树？\",\"force_remove_warning\":\"移除会永久删除未合并的改动。\",\"gateway_did_not_come_back_within_60s_reload_the\":\"网关 60 秒内未恢复。请重新加载页面。\",\"gateway_restarted_mid_sync_run_lost_check_git_st\":\"网关在同步中重启。请重新运行拉取+构建。\",\"git_status_failed\":\"git status 失败\",\"has_unmerged_work_removing_deletes_permanently\":\"有未合并的改动：移除会删除它。\",\"hide_legacy_worktrees\":\"隐藏 {{n}} 个旧版工作树\",\"hide_logs\":\"隐藏日志\",\"issues\":\"问题：\",\"keep_cutover\":\"保留切换\",\"keeps_name_the_live_target_and_discards_the_stag\":\"保持“{{name}}”上线；放弃切换到“{{staged}}”。\",\"keeps_the_live_checkout_the_live_target_and_disc\":\"放弃切换到 {{staged}}\",\"keeps_this_checkout_the_live_target_and_discards\":\"放弃切换到“{{staged}}”\",\"kept\":\"已保留\",\"kept_discard_untracked_hint\":\"勾选仅含暂存文件的行会删除这些文件。\",\"kept_force_hint\":\"勾选以强制：删除未合并的改动。\",\"legacy_worktrees_hidden_show\":\"已隐藏 {{n}} 个旧版工作树 · 展开\",\"live\":\"实时\",\"live_checkout_changed_to_name\":\"现在上线：“{{name}}”\",\"live_state_unknown\":\"无法获取在线状态\",\"live_state_unknown_help\":\"运行中的检出未知。设为运行版本前先确认。\",\"live_unverified\":\"实时？\",\"load_pod_logs\":\"加载 pod 日志\",\"loading\":\"正在加载…\",\"log\":\"日志 ▴\",\"log_2\":\"日志 ▾\",\"main\":\"· main\",\"make_live\":\"设为运行版本\",\"make_live_failed\":\"设为运行版本失败\",\"make_name_live\":\"将“{{name}}”设为运行版本？\",\"make_live_runs_path\":\"下次启动运行 {{path}}。\",\"marked_live_but_this_install_cant_confirm_it\":\"打包安装：无法确认\",\"more_actions\":\"更多操作\",\"no_candidates_found\":\"未找到候选项。\",\"no_checkout_found\":\"未找到 {{productName}} 检出目录\",\"no_commits_stale\":\"无提交，已过时\",\"no_venv_ui_build_yet_provision_builds_this_workt\":\"未构建：预配会构建\",\"no_worktrees_found\":\"未找到工作树\",\"nothing_selected\":\"未选择任何项\",\"nothing_to_prune\":\"没有可清理的项\",\"nothing_under_the_worktrees_root_yet\":\"暂无工作树\",\"open\":\"打开\",\"orphan_pods_label\":\"孤立 Pod 主目录：{{value}}\",\"parked_on_branch\":\"停留在 {{branch}}\",\"pending\":\"待处理\",\"pod_cpu\":\"CPU：{{value}}\",\"pod_cpu_usage\":\"Pod CPU 使用率\",\"pod_home_disk\":\"Pod 主目录磁盘：{{value}}\",\"pod_home_size\":\"Pod 主目录：{{value}}\",\"pod_homes_left_on_disk_with_no_live_pod\":\"无 pod 的 pod 主目录\",\"pod_memory\":\"内存：{{value}}\",\"pod_memory_of_ceiling\":\"已用内存 / 上限\",\"pod_running_on\":\"Pod：运行于：\",\"pod_start_failed\":\"pod 启动失败\",\"pod_task_chip_other\":\"{{n}} 个任务\",\"pod_task_count\":\"Pod 任务数\",\"pod_tasks\":\"任务：{{value}}\",\"pod_up_name\":\"pod 已启动：{{name}}\",\"pods_are_unavailable_on_this_host\":\"此处无法使用 pod\",\"pr\":\"PR：\",\"pr_closed_but_branch_has_newer_commits\":\"已关闭，有更新的提交\",\"pr_closed_but_verification_unavailable_retry\":\"PR 已关闭，未验证：重试\",\"pr_closed_not_on_main\":\"PR 已关闭 — 不在 main 上\",\"pr_closed_uncommitted_changes\":\"PR 已关闭 — 存在未提交的更改\",\"pr_merged\":\"PR 已合并\",\"pr_merged_but_new_commits_pushed_after_merge\":\"合并后有新提交\",\"pr_merged_but_verification_unavailable_retry\":\"PR 已合并，未验证：重试\",\"pr_merged_safe_to_remove_runs_git_worktree_remov\":\"PR 已合并：可安全移除。无法撤销。\",\"pr_merged_uncommitted_changes\":\"PR 已合并，存在未提交改动\",\"pr_open_or_unmerged_commits\":\"PR 未关闭或存在未合并提交\",\"pr_state_closed\":\"已关闭\",\"pr_state_merged\":\"已合并\",\"pr_state_open\":\"已打开\",\"protected_worktree\":\"受保护：main 或运行中\",\"provision\":\"预配\",\"provision_failed\":\"预配失败\",\"provision_failed_exit_code\":\"预配失败（退出码 {{code}}）\",\"provision_failed_status\":\"预配失败（{{status}}）\",\"provision_failed_to_start\":\"预配启动失败\",\"provision_polling_timed_out_check_pod_logs\":\"预配超时。请查看 pod 日志。\",\"provision_timed_out\":\"预配超时\",\"provisioned\":\"已预配\",\"provisioning\":\"预配中\",\"prune_complete\":\"清理完成\",\"prune_failed_count_other\":\"清理失败：{{count}} 个\",\"prune_failed_to_start\":\"清理启动失败\",\"prune_merged\":\"清理已合并\",\"prune_preview_failed\":\"清理预览失败\",\"prune_worktrees\":\"清理工作树\",\"pruned_worktrees_other\":\"已清理 {{count}} 个工作树\",\"pruned_worktrees_some_failed_other\":\"已清理 {{count}} 个工作树（{{failed}} 个失败）\",\"pruning_worktrees\":\"正在清理工作树\",\"pull_build_2\":\"拉取+构建\",\"pull_build_failed\":\"拉取+构建失败\",\"pull_build_failed_exit_code_detail\":\"拉取+构建失败（退出码 {{code}}）：{{detail}}\",\"pull_build_failed_to_start\":\"拉取+构建启动失败\",\"pull_build_main\":\"拉取 + 构建 main\",\"pulls_main_and_rebuilds_6_min_does_not_restart\":\"拉取 main 并重新构建（约 6 分钟）。不重启。\",\"pulls_main_rebuilds_then_restarts_keep_page_open\":\"拉取 main、重新构建（约 6 分钟）后重启。\",\"purpose\":\"用途：\",\"qa_pod_is_running_but_failing_its_health_check\":\"运行中，健康检查未通过\",\"qa_pod_is_running_click_open_to_use_it\":\"运行中：点“打开”使用\",\"qa_video\":\"QA + 视频\",\"rebase\":\"变基\",\"rebase_conflicts\":\"变基冲突\",\"rebase_failed\":\"变基失败\",\"rebase_name\":\"对“{{name}}”执行变基？\",\"rebase_onto_main\":\"变基到基础分支\",\"rebased_head\":\"已变基（HEAD {{head}}）\",\"refresh\":\"刷新\",\"refresh_fleet\":\"刷新机群\",\"remove\":\"移除\",\"remove_closed_pr\":\"移除（已关闭的 PR）\",\"remove_name\":\"移除“{{name}}”？\",\"remove_selected\":\"移除所选\",\"removed\":\"已移除\",\"removed_name\":\"已移除 {{name}}\",\"removes_worktrees_and_stops_pods_cannot_be_undon\":\"移除工作树并停止 pod。无法撤销。\",\"removing\":\"正在移除\",\"repoint_the_live_gateway_at_this_worktree_restar\":\"从这里运行网关（会重启）\",\"repoint_the_live_gateway_back_at_main_restarts_t\":\"从 main 运行网关（会重启）\",\"restart\":\"重启\",\"restart_failed\":\"重启失败\",\"restart_waits_for_removal\":\"正在移除。完成后再试。\",\"restart_gateway\":\"重启网关\",\"restart_gateway_2\":\"要重启网关吗？\",\"restart_gateway_to_apply_the_new_build\":\"重启以生效\",\"restart_pending\":\"待重启\",\"restart_pod\":\"重启 pod\",\"restarted_name\":\"已重启 {{name}}\",\"restarting_completes_the_pending_cutover_boots\":\"在“{{staged}}”上重启，而非当前检出。\",\"restarting_reconnecting\":\"正在重启 — 正在重连…\",\"rows_count_other\":\"{{n}} 行\",\"rows_filtered_count_other\":\"{{shown}} / {{n}} 行\",\"scanning_merged\":\"正在扫描已合并…\",\"select\":\"选择 {{name}}\",\"sort_behind\":\"排序：落后\",\"sort_name\":\"排序：名称\",\"sort_recent\":\"排序：最近\",\"sort_status\":\"排序：状态\",\"sort_worktrees\":\"排序工作树\",\"stages_name_as_the_live_target_to_finish_the_undo\":\"运行 `{{cmd}}` 后使用“{{name}}”。\",\"stages_the_code_behind_the_live_dashboard_manual\":\"运行 `{{cmd}}` 后上线。需要已构建的工作树。\",\"start\":\"启动\",\"starting\":\"正在启动…\",\"starting_pod_for_name_can_take_1_min\":\"正在启动 {{name}}…（约 1 分钟）\",\"stop_pod\":\"停止 pod\",\"stopped_name\":\"已停止 {{name}}\",\"stopping_pod\":\"正在停止 pod\",\"swaps_the_code_behind_the_live_dashboard_to_this\":\"在此工作树上重启网关。需要先构建。\",\"switches_the_live_dashboard_back_to_name_and_restarts\":\"在“{{name}}”上重启网关。\",\"sync_progress\":\"同步进度\",\"synced\":\"已同步\",\"synced_restart_gateway_to_apply_the_new_build\":\"已同步。重启以生效。\",\"syncing\":\"同步中\",\"the_live_gateway_on_this_port_runs_from_this_che\":\"运行中的网关来自这里\",\"the_primary_checkout_is_on_branch_not_base\":\"在 {{branch}} 而非 {{base}}：拒绝拉取+构建\",\"the_primary_checkout_this_fleet_is_discovered_fr\":\"主检出\",\"tickets\":\"工单：\",\"toggle_log\":\"切换日志\",\"toggle_provision_log\":\"切换预配日志\",\"token_mint_failed\":\"令牌签发失败\",\"total_disk_used_by_running_pod_homes\":\"pod 主目录磁盘用量\",\"uncommitted_changes\":\"未提交的更改\",\"undo_make_live_failed\":\"无法将仪表板切换回之前的版本\",\"restore_installed_build\":\"恢复已安装的版本\",\"live_target_pinned_notice\":\"仪表板运行的是工作树，不是已安装的版本。\",\"restore_installed_build_confirm_restart\":\"将用已安装的版本重启仪表板。工作树会保留。\",\"restore_installed_build_confirm_clear\":\"之前的“设为运行版本”只是暂存，从未生效，因此不会重启。\",\"restore_installed_build_confirm_manual\":\"要完成恢复，请在工作树文件夹之外的终端运行 {{cmd}}。\",\"restore_installed_build_failed\":\"无法恢复已安装的版本\",\"restore_installed_build_stop_worktree\":\"停止使用工作树\",\"restore_installed_restart_pending\":\"仍在运行工作树。请在工作树文件夹之外运行 {{cmd}} 以完成恢复。\",\"undo_to_name\":\"切换回 {{name}}\",\"up_to_date_with_main\":\"已与 main 同步\",\"verifying\":\"正在验证\",\"waiting_for_the_new_gateway_process_the_page_rel\":\"恢复后页面会自动刷新。\",\"worktrees_created_under_a_previous_repository_na\":\"在旧仓库名下创建\",\"add_host\":\"添加主机\",\"add_host_failed\":\"无法添加主机\",\"api_key\":\"API 密钥\",\"api_key_removed\":\"已移除 API 密钥\",\"api_key_saved\":\"已保存一个密钥。\",\"aws_profile\":\"AWS 配置文件\",\"branches\":\"分支\",\"host_kind\":\"主机类型\",\"host_online\":\"在线\",\"host_starting\":\"正在启动\",\"hosts\":\"主机\",\"hosts_unavailable\":\"无法读取主机\",\"no_aws_profiles\":\"未登记 AWS 配置文件\",\"no_branch_matches\":\"无匹配\",\"no_output_yet\":\"（暂无输出）\",\"no_pod_running\":\"没有运行中的 pod。\",\"pod_sign_in\":\"Pod 登录\",\"pods_on_host\":\"{{host}} 上的 pod\",\"pods_on_this_computer\":\"这台电脑上的 pod\",\"pr_state_draft\":\"草稿\",\"region\":\"区域\",\"remove_host_desc\":\"删除机器及其上的所有内容。无法撤销。\",\"remove_host_failed\":\"无法移除主机\",\"remove_host_name\":\"移除主机 {{name}}\",\"remove_key\":\"移除密钥\",\"replace_key\":\"更换密钥\",\"save\":\"保存\",\"set_up\":\"设置\",\"sign_in_api_key\":\"Kiro API 密钥\",\"sign_in_failed\":\"无法保存 pod 登录方式\",\"sign_in_help\":\"密钥由 Kiro Crew 保存，不会再次显示。\",\"sign_in_host\":\"这台电脑的登录\",\"sign_in_saved\":\"已保存 pod 登录方式\",\"sign_in_unavailable\":\"无法读取 pod 登录方式\",\"size\":\"规格\",\"stage_merged\":\"已合并\",\"stage_not_built\":\"未构建\",\"stage_ready\":\"就绪\",\"stage_ready_hint\":\"已构建：启动 pod\",\"stage_running\":\"运行中\",\"stage_unhealthy\":\"异常\",\"start_pod\":\"启动 pod\",\"this_computer\":\"这台电脑\",\"host_pods_other\":\"{{n}} 个 pod\",\"sync_timed_out\":\"30 分钟后超时\",\"prune_not_processed\":\"未处理\",\"logs_empty\":\"（空）\",\"notes\":\"提示\",\"pr_number_state\":\"#{{number}} {{state}}\",\"notes_count_other\":\"{{n}} 条提示\",\"host_cancelled\":\"已取消\",\"host_failed\":\"失败\",\"host_label\":\"名称（可选）\",\"host_launch_started\":\"已开始启动（约 10 分钟）\",\"host_limit_reached\":\"已达主机上限。请先移除一台。\",\"host_needs_sign_in\":\"等待你登录\",\"host_removed_when\":\"{{when}}移除\",\"host_removing\":\"正在移除 {{name}}\",\"host_stopped\":\"已停止\",\"hosts_need_newer\":\"主机需要更新版本的 Kiro Crew\",\"hosts_not_approved\":\"请在“应用”中批准 Dev Fleet 的新权限。\",\"lifetime_hours\":\"存活时长（小时）\",\"profile_registered\":\"已登记配置文件 {{name}}\",\"profiles_cannot_list\":\"列出配置文件需要 AWS CLI v2\",\"profiles_unavailable\":\"无法读取 AWS 配置文件\",\"region_placeholder\":\"配置文件的区域\",\"register_profile_failed\":\"无法登记该配置文件\",\"remove_host\":\"删除机器\",\"sign_in_needs_newer\":\"需要更新版本的 Kiro Crew\",\"sign_in_not_approved\":\"请在“应用”中批准 Dev Fleet 的新权限。\",\"step_connect\":\"正在连接\",\"step_preflight\":\"正在检查\",\"step_provision\":\"正在准备\",\"step_signin\":\"正在登录\",\"host_up_unsigned\":\"已启动，未登录\",\"host_sign_in_with_key\":\"用 API 密钥登录\",\"pod_open_forward\":\"已在 {{host}} 打开 {{name}}（2 小时链接）\",\"pod_starting_on_host\":\"正在 {{host}} 上启动 {{name}}（{{commit}}）\",\"pod_dirty_not_shipped\":\"{{name}} 的未提交改动未发送\",\"remote_phase\":\"在 {{host}} 上：{{phase}}\",\"remote_failed\":\"pod 没有启动。\",\"host_removing_state\":\"正在移除\",\"host_removal_failed\":\"移除失败\",\"host_removal_retry\":\"已尝试 {{n}} 次\",\"host_pods_of_max\":\"{{n}} / {{max}} 个 pod\",\"host_pod_limit\":\"主机已满（{{n}} / {{max}} 个 pod）\",\"remote_link_open\":\"链接已打开，{{when}}关闭\",\"close_link\":\"关闭链接\",\"link_closed\":\"已关闭到 {{name}} 的链接\",\"host_not_ready_note\":\"{{host}} 尚未在线。\",\"pods_limits_not_enforced\":\"无 pod 限制\",\"pods_unreadable\":\"无法读取 pod：{{reason}}\",\"host_pods_unknown\":\"Pod 数未知\",\"machine_name\":\"机器名\",\"machine_name_after\":\"{{prefix}} 之后的机器名\",\"machine_name_rule\":\"{{prefix}} 之后最多 {{max}} 个字符\",\"machine_name_none_fits\":\"没有适合此通道的名称\",\"host_failed_note\":\"{{host}} 失败。请在侧栏中移除。\",\"pod_process_died\":\"进程已退出\",\"pod_process_died_hint\":\"崩溃或被终止。“启动 pod”会重启它。\",\"host_code_help\":\"在登录页面输入此登录码。\",\"host_code_open\":\"打开登录页面\",\"host_code_new\":\"显示新的登录码\",\"host_code_signed_in\":\"已登录。\",\"host_code_not_waiting\":\"没有待处理的登录。\",\"host_code_unreadable\":\"未返回登录码。\",\"host_code_settings\":\"Remote Crew 设置\",\"host_sign_in_legend\":\"登录 Kiro\",\"host_sign_in_with_code\":\"用登录码登录\",\"host_sign_in_skip\":\"保持未登录\",\"no_aws_profiles_anywhere\":\"没有 AWS 配置文件。请先运行 aws configure。\",\"pod_state_unknown\":\"状态未知\",\"pod_state_unknown_hint\":\"无法读取 pod\",\"sign_in_in_effect\":\"生效中\",\"sign_in_key_works\":\"可用\",\"sign_in_key_missing\":\"未保存密钥\",\"sign_in_host_works\":\"可用\",\"sign_in_host_needs\":\"需要登录并开启预览\",\"new_pod_from_source\":\"从源创建新 Pod\",\"source_help\":\"在 {{host}} 上启动。\",\"source_search\":\"分支、#PR 或提交\",\"source_choose\":\"源\",\"source_use_typed\":\"使用 {{text}}\",\"source_group_channels\":\"渠道\",\"source_group_insider\":\"Insider 版本\",\"source_group_stable\":\"稳定版本\",\"source_group_lts\":\"LTS 版本\",\"source_group_configured\":\"已配置的渠道\",\"source_group_prs\":\"打开的拉取请求\",\"source_group_branches\":\"分支\",\"source_main_sub\":\"最新提交，{{commit}}\",\"source_nightly_sub\":\"main 位于 {{commit}}，构建于 {{built}}\",\"source_newest\":\"最新：{{version}}\",\"source_channel_pinned\":\"{{label}}：固定提交\",\"source_channel_empty\":\"没有列出的版本\",\"source_channel_skipped\":\"已跳过渠道：{{reason}}\",\"source_owner_only_remote\":\"仅所有者（远程 {{remote}}）\",\"source_pr_by\":\"作者 {{author}}\",\"source_fork\":\"Fork\",\"source_fork_confirm\":\"{{author}} 的分叉 #{{number}}（{{commit}}）会以你的身份在此运行。仍然启动。\",\"source_fork_no_head\":\"无法读取 #{{number}} 的头提交，因此无法启动。\",\"source_more_rows\":\"还有 {{n}} 项：输入以筛选\",\"source_older\":\"更早版本：输入如 stable:0.9.0\",\"source_no_gh\":\"登录 gh 以列出拉取请求\",\"source_reset_needed\":\"Windows 上的 Pod 无法重启。更新会删除它的数据。\",\"source_reset_go\":\"删除数据并重启\",\"source_list_failed\":\"无法列出源\",\"source_stop_after\":\"执行到\",\"source_stop_worktree\":\"仅工作树\",\"source_stop_build\":\"构建，不启动\",\"source_stop_start\":\"构建并启动\",\"source_remote_builds\":\"由 {{host}} 构建\",\"source_existing\":\"更新 {{name}}，仅快进\",\"source_build_note\":\"不是发布版本\",\"source_start\":\"构建并启动\",\"source_build\":\"构建\",\"source_make_worktree\":\"创建工作树\",\"source_update_rebuild\":\"更新并重新构建\",\"source_start_failed\":\"无法启动\",\"source_steps\":\"步骤\",\"source_job_head\":\"{{host}} 上的 {{source}}\",\"source_step_resolve\":\"查找提交\",\"source_step_fetch\":\"拉取\",\"source_step_worktree\":\"工作树\",\"source_step_build\":\"构建\",\"source_step_start\":\"启动 Pod\",\"source_state_pending\":\"等待中\",\"source_state_active\":\"进行中\",\"source_state_done\":\"已完成\",\"source_state_skipped\":\"已跳过\",\"source_state_failed\":\"失败\",\"source_done_up\":\"Pod {{name}} 已启动。\",\"source_done_stopped\":\"{{name}} 已就绪，未启动\",\"source_ended_ok\":\"{{name}} 已就绪\",\"source_moved\":\"{{name}} 已变化：{{at}} → {{now}}\",\"source_pull_rebuild\":\"拉取并重新构建\",\"sign_in_host_login\":\"这台电脑的 Kiro Crew 登录\",\"sign_in_reason_locked\":\"被此版本锁定\",\"sign_in_reason_not_signed_in\":\"在这台电脑上登录\",\"sign_in_reason_no_lend\":\"在“应用”中批准\",\"sign_in_reason_not_allowed\":\"保存后开启\",\"sign_in_reason_unknown\":\"不可用\",\"host_code_lapsed\":\"登录码已过期\",\"host_code_left\":\"还剩 {{n}} 秒\",\"host_code_ran_out\":\"登录码已过期\",\"host_pod_key_sent\":\"已发送 pod 密钥\",\"host_pods_signed_in_too\":\"其上的 pod 也会登录\",\"host_pods_not_signed_in\":\"其上的 pod 不会登录\",\"pod_problem_locked\":\"未登录：被此版本锁定\",\"pod_problem_not_allowed\":\"未登录：请选择 pod 登录方式\",\"pod_problem_no_lend_grant\":\"未登录：在“应用”中批准\",\"pod_problem_no_host_gateway\":\"未登录：Kiro Crew 运行后重启\",\"pod_problem_host_not_signed_in\":\"未登录：在这台电脑上登录\",\"sign_in_not_set_up\":\"未设置\",\"sign_in_old_host_on\":\"未设置：仅在预览开启时可用。\",\"sign_in_old_host_off\":\"未设置：新 pod 启动时未登录。\",\"sign_in_open_apps\":\"在应用中打开 Dev Fleet\",\"sign_in_recheck\":\"重新检查\",\"host_elapsed_min\":\"{{n}} 分钟\",\"host_state_step\":\"{{state}}：{{step}}，{{elapsed}}\",\"host_state_step_only\":\"{{state}}：{{step}}\",\"reason_details\":\"详细信息\",\"remote_row_clean\":\"没有遗留未发送的内容\",\"remote_row_commit\":\"已发送 {{commit}}\",\"remote_row_dirty\":\"未提交的改动未发送\",\"remote_row_phase\":\"阶段：{{phase}}\",\"remote_stuck_job\":\"{{phase}} 已 {{n}} 分钟；主机任务已停止。\",\"remote_stuck_phase\":\"{{phase}} 已 {{n}} 分钟，无变化。\",\"remote_stuck_title\":\"Pod 可能卡住\",\"pods_limits_tip\":\"此处没有 systemd：内存、CPU 和任务数限制关闭，崩溃的 pod 会保持停止。\",\"source_build_tip\":\"显示为下一版本和源码构建，并使用这台电脑的引擎。\",\"host_removing_for\":\"正在移除，{{n}} 秒\",\"remote_job_gone\":\"主机任务已结束。\",\"remote_phase_timed_out\":\"步骤超时。\",\"remote_job_stopped\":\"主机任务已停止。\",\"already_running\":\"已在运行\",\"already_stopped\":\"已停止\",\"recorded_for_next_boot\":\"保持运行，下次启动时生效\",\"already_gone\":\"已被移除\",\"provision_elsewhere\":\"正在别处构建\",\"live_changed_elsewhere\":\"已在别处更改\",\"add_host_billed\":\"在你的账号中计费的机器\",\"host_count_of_max\":\"{{live}} / {{max}}\",\"removed_after_h\":\"{{hours}} 小时后移除\",\"hours_short\":\"{{n}} 小时\",\"host_options\":\"选项\",\"profile_new\":\"新\",\"pod_reading\":\"读取中\",\"pod_sign_in_host\":\"主机登录\",\"pod_sign_in_api_key\":\"API 密钥\",\"pod_sign_in_host_login\":\"这台电脑\",\"pod_sign_in_none\":\"未登录\",\"host_nothing_created\":\"未创建任何资源\",\"host_forget\":\"忘记\",\"host_forget_at\":\"{{when}}可忘记\",\"host_may_remain\":\"这些可能仍在产生费用。\",\"host_not_forgotten\":\"未忘记\",\"host_removal_next\":\"下次 {{when}}\",\"checkout_set_label\":\"选择 checkout\",\"host_removing_note\":\"正在移除 {{host}}。\",\"host_removal_failed_note\":\"移除 {{host}} 失败，将重试。\",\"pod_host_removing\":\"主机移除中\",\"remote_sent\":\"已发送 {{size}}，{{s}} 秒\",\"remote_sent_thin\":\"瘦包\",\"remote_sent_whole\":\"完整包\",\"remote_sent_nothing\":\"主机已有\",\"remote_sent_public\":\"来自公开 main\",\"remote_pack_whole\":\"完整发送：此处缺少对象。\",\"change\":\"更改\",\"checkout_path\":\"路径\",\"checkout_env_override\":\"KIROCREW_DEVFLEET_REPO 优先。\",\"checkout_own_risk\":\"运行 Kiro Crew：Pull+Build 会重建它。\",\"fetch_bases_offer\":\"先拉取，下次发送更小\",\"fetch_bases_what\":\"{{n}} 个版本，约 {{mib}} MiB\",\"fetch_bases_on\":\"先拉取：开\",\"turn_off\":\"关闭\",\"nothing_sent\":\"未发送\",\"sent_size\":\"已发送 {{size}}\",\"rebuilding\":\"正在重新构建\",\"new_machine\":\"新机器\",\"existing_machine\":\"已有机器\",\"ssh_destination\":\"SSH 地址\",\"ssh_destination_placeholder\":\"别名或 user@host\",\"ssh_port\":\"端口\",\"can_run_pods\":\"可运行 Pod\",\"cannot_run_pods\":\"不能运行 Pod\",\"run_in_terminal\":\"在你的终端中运行\",\"copy\":\"复制\",\"key_not_checked_details\":\"你的 ssh 配置不检查这台主机的密钥。\",\"not_ready\":\"未就绪\",\"detach_host_name\":\"断开 {{name}}\",\"detach_keeps\":\"断开后机器和文件都保留。\",\"also_delete_pods_folder\":\"同时删除主机 Pod 文件夹\",\"detach\":\"断开\",\"host_detached\":\"已断开 {{name}}\",\"host_other_app\":\"已为其他应用连接\",\"attach_user_tip\":\"正在确认 SSH 用户\",\"pod_sign_in_differs_tip\":\"Pod 设置为 {{mode}}\",\"key_remove_pending\":\"密钥待删除\",\"key_acknowledge\":\"允许它接收密钥\",\"owner_must_read\":\"需要这台机器的主人确认：\",\"provider\":\"提供方\",\"billed_for\":\"计费：{{what}}\",\"size_vcpu\":\"{{n}} vCPU\",\"size_gb\":\"{{n}} GB\",\"inferred_not_fetched\":\"在你选定之前，不会获取或更改其中任何内容。\",\"not_fetched\":\"未获取\",\"host_attached\":\"已接入机器\",\"host_attached_no_pods\":\"已接入机器，但还不能运行 pod\",\"detach_stops_pods_other\":\"它在那里的 {{count}} 个 pod 会被停止。\",\"host_failed_still_bills\":\"机器仍在运行并计费，直到移除\",\"host_not_listed\":\"此主机暂时不在主机列表中。\"},\"coreNotices\":{\"attach_notice\":\"那里的 Pod 以 {{user}} 身份运行，可以读取和修改该用户的文件。\",\"attach_key_notice\":\"那里的 Pod 以 {{user}} 身份运行，可以读取和修改该用户的文件，并会收到 Pod 的 Kiro API 密钥。\"}}")
	}
};
var own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
function lookup(catalog, key) {
	let node = catalog;
	for (const part of key.split(".")) {
		if (node === void 0 || typeof node === "string" || !own(node, part)) return void 0;
		node = node[part];
	}
	return typeof node === "string" ? node : void 0;
}
/** The catalogs to try for `locale`, most specific first, always ending in English. */
function localeChain(locale) {
	const chain = [];
	const add = (candidate) => {
		if (own(CATALOGS, candidate) && !chain.includes(candidate)) chain.push(candidate);
	};
	add(locale);
	add(locale.split("-")[0]);
	add("en");
	return chain;
}
function currentLocale() {
	try {
		const locale = activeLocale();
		return typeof locale === "string" && locale ? locale : "en";
	} catch {
		return "en";
	}
}
var PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;
function pluralSuffix(locale, count) {
	try {
		return new Intl.PluralRules(locale).select(count);
	} catch {
		return "other";
	}
}
/**
* The product name the dashboard's catalogs render as `{{productName}}`. The stock
* dashboard resolves it to "Kiro Crew"; an edition may rename it, which the App
* SDK does not expose to a bundle, so this page always says "Kiro Crew".
*/
var PRODUCT_NAME = "Kiro Crew";
function fill(text, vars) {
	return text.replace(PLACEHOLDER, (whole, name) => {
		if (vars && own(vars, name) && vars[name] != null) return String(vars[name]);
		return name === "productName" ? PRODUCT_NAME : whole;
	});
}
function t(key, vars) {
	const count = vars && typeof vars.count === "number" ? vars.count : void 0;
	for (const locale of localeChain(currentLocale())) {
		const catalog = CATALOGS[locale];
		if (count !== void 0) {
			const forms = [`${key}_${pluralSuffix(locale, count)}`, `${key}_other`];
			for (const form of forms) {
				const text = lookup(catalog, form);
				if (text !== void 0) return fill(text, vars);
			}
		}
		const text = lookup(catalog, key);
		if (text !== void 0) return fill(text, vars);
	}
	return key;
}
/** The name the page's components call `t` by, kept from the built-in. */
var i18nT = t;
// src/devFleetApi.ts
var bound = null;
/** Bind the host's scoped client. The root component calls it on every render. */
function bindAppApi(api) {
	bound = api;
}
function client() {
	if (!bound) throw new Error("Dev Fleet API used before the page bound the host client");
	return bound;
}
var DevFleetApiError = class extends Error {
	status;
	body;
	/** The refusal came from an access proxy in front of the gateway, not the gateway. */
	edgeChallenge;
	constructor(status, message, body, edgeChallenge = false) {
		super(message);
		this.name = "DevFleetApiError";
		this.status = status;
		this.body = body;
		this.edgeChallenge = edgeChallenge;
	}
};
var HTML_DOCUMENT_START = /^<(?:!doctype\s|html[\s>])/i;
var looksLikeHtmlDocument = (body) => HTML_DOCUMENT_START.test(body.trim());
/**
* An access proxy's sign-in page: a 401/403 whose body is an HTML document. The
* dashboard's own client also reads the content type; the host's scoped-client
* error carries only the status and the body, so the body decides here.
*/
var isEdgeChallenge = (status, body) => (status === 401 || status === 403) && looksLikeHtmlDocument(body);
/** The dashboard's `friendlyErrText` / `statusErrText` order, for this app's refusals. */
function messageOf(status, body) {
	if (isEdgeChallenge(status, body)) return i18nT("api.client.proxy_challenge_reload");
	const trimmed = body.trim();
	try {
		const parsed = JSON.parse(trimmed);
		for (const field of [
			parsed?.error,
			parsed?.detail,
			parsed?.message
		]) if (typeof field === "string" && field) return field;
	} catch {}
	if (trimmed && !looksLikeHtmlDocument(trimmed)) return body;
	return (status === 502 || status === 503) && looksLikeHtmlDocument(body) ? i18nT("api.client.server_temporarily_unavailable_http_status", { status }) : `HTTP ${status}`;
}
var onCheckoutConflict = null;
/** The page's listener for an action refused because two parts name different checkouts. */
function setCheckoutConflictListener(fn) {
	onCheckoutConflict = fn;
}
function reportConflict(status, body) {
	if (status !== 409 || !onCheckoutConflict) return;
	try {
		const b = JSON.parse(body);
		if (b?.code !== "checkout_mismatch") return;
		const s = (v) => typeof v === "string" ? v : "";
		onCheckoutConflict({
			error: s(b.error),
			here: s(b.checkouts?.here),
			other: s(b.checkouts?.other)
		});
	} catch {}
}
function translate(e) {
	const err = e;
	if (err && err.name === "AppApiError" && typeof err.status === "number") {
		const body = typeof err.body === "string" ? err.body : "";
		reportConflict(err.status, body);
		throw new DevFleetApiError(err.status, messageOf(err.status, body), body, isEdgeChallenge(err.status, body));
	}
	throw e;
}
/** The header every action carries with the checkout the page shows (backend `checkout_resolution`). */
var CHECKOUT_HEADER = "X-Dev-Fleet-Checkout";
var shownCheckout = "";
/**
* The main checkout the page shows (the fleet's `main_repo`). Each request that acts
* sends it, and the gateway and the backend refuse `checkout_mismatch` when it is not
* theirs, so a click never acts on another checkout than the one on screen.
*/
function setShownCheckout(path) {
	shownCheckout = typeof path === "string" ? path : "";
}
function withCheckout(opts) {
	const method = String(opts?.method || "GET").toUpperCase();
	if (!shownCheckout || method === "GET" || method === "HEAD") return opts;
	const headers = new Headers(opts?.headers);
	headers.set(CHECKOUT_HEADER, encodeURIComponent(shownCheckout));
	return {
		...opts,
		headers
	};
}
async function request(path, opts, base = appBase()) {
	try {
		return await client().request(base + path, {
			credentials: "same-origin",
			...withCheckout(opts)
		});
	} catch (e) {
		return translate(e);
	}
}
function get(path) {
	return request(path);
}
function post(path, body) {
	return request(path, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body)
	});
}
/** GET a route the GATEWAY process serves (`/api/apps/dev-fleet/...`). */
function getGateway(path) {
	return request(path, void 0, gatewayBase());
}
/** POST to a route the GATEWAY process serves (`/api/apps/dev-fleet/...`). */
function postGateway(path, body) {
	return request(path, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body)
	}, gatewayBase());
}
/** The gateway's live-target cutover: Make live, its staged cancel and its undo. */
var CUTOVER_PATH = "/api/gateway/live-target/cutover";
/** The gateway's way back from a cutover to the installed build. */
var RESTORE_PATH = "/api/gateway/live-target/restore";
/** Kiro Crew's own restart, the one Settings → About uses. */
var RESTART_PATH = "/api/restart";
/**
* Kiro Crew's pod sign-in: the saved mode, and the Kiro API key pods sign in with.
* The page sends the key here, on the owner's own session, and nowhere else.
*/
var SIGN_IN_PATH = "/api/pods/sign-in";
/** Removes the saved pod key; Kiro Crew then sets the mode back to `host`. */
var SIGN_IN_REMOVE_PATH = "/api/pods/sign-in/remove";
/**
* Kiro Crew's own sign-in of a launched host that waits at `awaiting_signin`
* (`POST /api/cloud/launch/<job>/signin` shows its code, `.../signin/restart` asks for
* a new one). The page calls them on the owner's own session; the code never passes
* through Dev Fleet's backend or a tool. `permissions.api` declares the launch
* sign-in entry, whose wildcard segment covers the job id.
*/
function hostSignInPath(jobId, restart = false) {
	return `/api/cloud/launch/${encodeURIComponent(jobId)}/signin${restart ? "/restart" : ""}`;
}
/** POST to a launched host's sign-in route (`hostSignInPath`). */
function postHostSignIn(jobId, restart = false) {
	return request("", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: "{}"
	}, hostSignInPath(jobId, restart));
}
/**
* Kiro Crew's own forget of a launched host whose removal keeps failing
* (`POST /api/cloud/launch/<job>/forget`). Owner only: the page calls it on the owner's
* own session; an app token gets 403 `cloud_owner_only`, so a chat forgets a host only
* through Kiro Crew's own owner action, after the owner's yes there. Its `permissions.api` entry puts a `*` where the job id is, and
* Kiro Crew reads that `*` as exactly one path segment, so it admits this route alone.
*/
function hostForgetPath(jobId) {
	return `/api/cloud/launch/${encodeURIComponent(jobId)}/forget`;
}
/** POST to a launched host's forget route (`hostForgetPath`). */
function postHostForget(jobId) {
	return request("", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: "{}"
	}, hostForgetPath(jobId));
}
/**
* Kiro Crew's owner routes for a machine the owner attaches over SSH (`devFleetAttach`
* names them). The page calls them on the owner's own session; `permissions.api`
* declares `=/api/hosts/attached` and one entry each for a host's check and detach (a `*`
* standing for its job id).
*/
function callAttachRoute(path, method, body) {
	return request("", {
		method,
		headers: { "Content-Type": "application/json" },
		body: body === void 0 ? void 0 : JSON.stringify(body)
	}, path);
}
/** GET one of Kiro Crew's own routes (`SIGN_IN_PATH`). */
function getHost(path) {
	return request("", void 0, path);
}
/** POST to one of Kiro Crew's own routes (`CUTOVER_PATH`, `RESTART_PATH`, the sign-in ones). */
function postHost(path, body) {
	return request("", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body)
	}, path);
}
/**
* The live gateway's start identity as the backend reports it now, or null when it
* cannot be read. `POST /api/restart` names none, so a restart reads it first and
* waits for a different one (`awaitGatewayBackGlobal`).
*/
async function gatewayStartId() {
	try {
		const id = (await get("/health"))?.start_id;
		return typeof id === "string" || typeof id === "number" ? String(id) : null;
	} catch {
		return null;
	}
}
/**
* Whether a refused restart was Kiro Crew waiting out a worktree removal: it answers
* `POST /api/restart` with 409 `removal_in_progress` while one runs, since the restart
* would cut its `git worktree remove` mid-way.
*/
function restartHeldByRemoval(e) {
	if (!(e instanceof DevFleetApiError) || e.status !== 409) return false;
	try {
		return JSON.parse(e.body)?.code === "removal_in_progress";
	} catch {
		return false;
	}
}
/** The backend's restart-handshake health (`/apps/dev-fleet/api/health`), unparsed. */
function rawHealth(signal) {
	return client().raw(`${appBase()}/health`, {
		credentials: "same-origin",
		signal
	});
}
/** This app's backend status from the host's app list, or null when it cannot be read. */
async function backendStatus() {
	const apps = await request("", void 0, "/api/apps");
	return (Array.isArray(apps) ? apps.find((a) => a.name === appName()) : void 0)?.backend_status ?? null;
}
// src/host/ui.tsx
/**
* The dashboard components the page uses. Those the App SDK exports
* (`@kirocrew/app-sdk/ui`) are the host's own, re-exported unchanged. Two are not
* in the SDK and are local:
*
* - `Checkbox`, the dashboard's bare themed checkbox, copied as is;
* - `SimpleSelect`, the dashboard's Radix select, here a themed native `<select>`
*   with the same props the page passes (options, labels, value, onChange and an
*   accessible name). Its open list is drawn by the browser.
*/
var Checkbox = forwardRef(({ style, ...rest }, ref) => /* @__PURE__ */ jsx("input", {
	ref,
	type: "checkbox",
	style: {
		margin: 0,
		accentColor: "var(--accent)",
		cursor: "pointer",
		...style
	},
	...rest
}));
Checkbox.displayName = "Checkbox";
var SELECT_STYLE = {
	height: 32,
	padding: "0 28px 0 10px",
	borderRadius: 8,
	border: "1px solid var(--border)",
	background: "var(--card)",
	color: "var(--text)",
	fontSize: 13,
	cursor: "pointer"
};
function SimpleSelect({ options, optionLabels, value, onChange, className, style, ...rest }) {
	return /* @__PURE__ */ jsx("select", {
		className,
		style: {
			...SELECT_STYLE,
			...style
		},
		value,
		onChange: (e) => onChange(e.target.value),
		...rest,
		children: options.map((opt, i) => /* @__PURE__ */ jsx("option", {
			value: opt,
			children: optionLabels?.[i] ?? opt
		}, opt))
	});
}
// src/devFleetCodes.ts
/**
* The short sentence the page shows for a code Kiro Crew or this app's backend answers,
* in the reader's language. A refusal code the page has no entry for keeps the
* backend's own sentence (`hosts_seam._TEXTS`, which the agent tools say too).
*/
var CODE_KEYS = {
	job_gone: "pages.devFleetPage.remote_job_gone",
	phase_timed_out: "pages.devFleetPage.remote_phase_timed_out",
	job_stopped: "pages.devFleetPage.remote_job_stopped",
	already_running: "pages.devFleetPage.already_running",
	already_stopped: "pages.devFleetPage.already_stopped",
	recorded_for_next_boot: "pages.devFleetPage.recorded_for_next_boot",
	already_gone: "pages.devFleetPage.already_gone",
	pod_reset_needs_yes: "pages.devFleetPage.source_reset_needed",
	provision_elsewhere: "pages.devFleetPage.provision_elsewhere",
	stage_changed: "pages.devFleetPage.live_changed_elsewhere",
	undo_changed: "pages.devFleetPage.live_changed_elsewhere",
	already_live: "pages.devFleetPage.live_changed_elsewhere"
};
/** The page's sentence for *code*, or null when the page has none of its own. */
function codeSentence(code) {
	return typeof code === "string" && Object.prototype.hasOwnProperty.call(CODE_KEYS, code) ? i18nT(CODE_KEYS[code]) : null;
}
/** Codes that are an ordinary outcome of something else acting, not a failure. */
var ELSEWHERE_CODES = /* @__PURE__ */ new Set([
	"already_running",
	"already_stopped",
	"already_gone",
	"provision_elsewhere",
	"stage_changed",
	"undo_changed",
	"already_live",
	"busy_elsewhere",
	"sync_already_running",
	"bases_gone"
]);
// src/host/backendStatus.ts
/**
* Banner copy for an app whose backend is repeatedly failing to restart: the
* dashboard's `utils/backendStatus`, copied, with its two strings in this app's
* own catalogs (`apps.backend.*`).
*/
function restartExhaustedNotice(appLabel, status) {
	const exhausted = status?.restart_exhausted;
	if (!exhausted) return null;
	const count = Number.isFinite(exhausted.attempts) && exhausted.attempts > 0 ? Math.floor(exhausted.attempts) : 1;
	return {
		title: i18nT("apps.backend.restart_exhausted_title", { app: appLabel }),
		message: i18nT("apps.backend.restart_exhausted_message", {
			app: appLabel,
			count
		})
	};
}
// src/host/format.ts
/**
* Locale formatting. `fmtNumber`, `fmtRelative` and `compareText` are the host's
* own, from the App SDK. `fmtUnit`, `fmtBytes` and `fmtPercent` are the
* dashboard's (`i18n/format.ts`), which the SDK does not export; they are built
* here on the SDK's `fmtNumber`, with the same rules.
*/
/** A ratio as a percentage (`0.42` -> `42%`). */
function fmtPercent(ratio, options) {
	if (!Number.isFinite(ratio)) return "—";
	return fmtNumber(ratio, {
		style: "percent",
		maximumFractionDigits: 0,
		...options
	});
}
/**
* A quantity with its unit, never broken across lines: every plain space in the
* formatted value becomes U+00A0, so all 13 locales wrap the same way.
*/
function fmtUnit(value, unit, options) {
	if (!Number.isFinite(value)) return "—";
	return fmtNumber(value, {
		style: "unit",
		unit,
		unitDisplay: "narrow",
		...options
	}).replace(/ /g, "\xA0");
}
function roundToDigits(value, digits) {
	const step = 10 ** digits;
	return Math.sign(value) * Math.round(Math.abs(value) * step) / step;
}
/** Bytes in base-1000 units (`1.2 GB`), as the dashboard shows them. */
function fmtBytes(bytes, options) {
	if (!Number.isFinite(bytes)) return "—";
	const digits = options?.maximumFractionDigits;
	const b = roundToDigits(bytes, digits ?? 0);
	if (Math.abs(b) < 1e3) return fmtUnit(b, "byte", {
		maximumFractionDigits: 0,
		...options
	});
	const kb = roundToDigits(bytes / 1e3, digits ?? 1);
	if (Math.abs(kb) < 1e3) return fmtUnit(kb, "kilobyte", {
		maximumFractionDigits: 1,
		...options
	});
	const mb = roundToDigits(bytes / 1e3 ** 2, digits ?? 1);
	if (Math.abs(mb) < 1e3) return fmtUnit(mb, "megabyte", {
		maximumFractionDigits: 1,
		...options
	});
	const gb = roundToDigits(bytes / 1e3 ** 3, digits ?? 1);
	if (Math.abs(gb) < 1e3) return fmtUnit(gb, "gigabyte", {
		maximumFractionDigits: 1,
		...options
	});
	return fmtUnit(bytes / 1e3 ** 4, "terabyte", {
		maximumFractionDigits: 1,
		...options
	});
}
// src/devFleetPageModel.ts
/**
* The Dev Fleet page's React-free model: the fleet payload types, the sync
* step-marker protocol and its failure tail, the restart identity handshake and
* its route-independent watcher, the provision progress model, the prune
* verdict and status labels, the Switch back dismissal receipt and the small
* formatters the rows use.
*/
var UNDO_DISMISSED_STORAGE_KEY = () => appStorageKey("undo-dismissed");
function readDismissedUndoKey() {
	try {
		return window.sessionStorage.getItem(UNDO_DISMISSED_STORAGE_KEY());
	} catch {
		return null;
	}
}
function persistDismissedUndoKey(key) {
	try {
		if (key == null) window.sessionStorage.removeItem(UNDO_DISMISSED_STORAGE_KEY());
		else window.sessionStorage.setItem(UNDO_DISMISSED_STORAGE_KEY(), key);
	} catch {}
}
var POLL_MS$1 = 12e3;
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
var STEP_MARKER_RE = /^::step::(\d+)::(.+)$/;
var STEPERR_MARKER_RE = /^::steperr::(\d+)::([\s\S]*)$/;
function filterStepMarkers(lines) {
	return lines.filter((l) => !STEP_MARKER_RE.test(l) && !STEPERR_MARKER_RE.test(l));
}
/**
* The failure text for a finished sync OR provision run, from its output alone.
*
* Both runners emit the same `::steperr::` markers for the step that failed, so
* the two failure notices are named by one rule rather than two.
*
* Prefers the failing step's stderr tail (`::steperr::`) over the last output
* line. The last line is only a good guess when the failing process wrote
* nothing to stdout: npm prints its diagnosis FIRST and its "a complete log of
* this run can be found in ..." pointer LAST, and git prints `Updating a..b` to
* stdout before a refused fast-forward errors on stderr -- so in both cases the
* final line is the least informative one produced. Falls back to that last-line
* rule for a run from a gateway that emits no `::steperr::` markers.
*/
function syncFailureTail(out) {
	const stderrTail = out.map((l) => STEPERR_MARKER_RE.exec(l)?.[2]).filter((t) => !!t && !!t.trim());
	if (stderrTail.length) return stderrTail.join("\n");
	return [...out].reverse().find((l) => l?.trim() && !STEP_MARKER_RE.test(l) && !STEPERR_MARKER_RE.test(l)) || "";
}
var RESTART_TIMEOUT_MS = 6e4;
function gatewayRecovered(capturedId, currentId) {
	if (capturedId == null || currentId == null) return false;
	return String(currentId) !== String(capturedId);
}
var _restartAc = null;
var _activeSyncPolls = /* @__PURE__ */ new Set();
/**
* Poll the gateway's health endpoint until it comes back with a different
* start_id, then reload the page. Route-independent: survives React unmount.
*/
async function awaitGatewayBackGlobal(capturedId) {
	_restartAc?.abort();
	const ac = new AbortController();
	_restartAc = ac;
	const deadline = Date.now() + RESTART_TIMEOUT_MS;
	await sleep(3e3);
	while (Date.now() < deadline) {
		if (ac.signal.aborted) return "aborted";
		try {
			if (capturedId == null) {
				await fetch("/", { signal: AbortSignal.timeout(3e3) });
				window.location.reload();
				return "reloaded";
			}
			if (gatewayRecovered(capturedId, (await (await rawHealth(AbortSignal.timeout(3e3))).json().catch(() => null))?.start_id)) {
				window.location.reload();
				return "reloaded";
			}
		} catch (e) {
			if ((e?.name === "AppApiError" ? e.status : void 0) === 404) {
				window.location.reload();
				return "reloaded";
			}
		}
		await sleep(2e3);
	}
	return "timeout";
}
function lastLine(lines) {
	if (!lines) return "";
	for (let i = lines.length - 1; i >= 0; i--) {
		const l = lines[i];
		if (l?.trim() && !STEPERR_MARKER_RE.test(l)) return l;
	}
	return "";
}
function provPhase(lines) {
	if (!lines) return null;
	for (let i = lines.length - 1; i >= 0; i--) {
		const l = (lines[i] || "").toLowerCase();
		if (l.includes("building dist") || l.includes("npm run build") || l.includes("vite") || l.includes("tsc ")) return "dist";
		if (l.includes("creating venv") || l.includes("pip install") || l.includes("venv")) return "venv";
	}
	return null;
}
/**
* Map a machine prune verdict code to a human-readable reason. Used both for
* candidate rows and for surfacing WHY a kept row was not pruned. Exported so
* the mapping can be unit-tested directly.
*/
function pruneVerdictLabel(code) {
	switch (code) {
		case "merged": return i18nT("pages.devFleetPage.pr_merged");
		case "closed": return i18nT("pages.devFleetPage.pr_closed_not_on_main");
		case "closed_dirty": return i18nT("pages.devFleetPage.pr_closed_uncommitted_changes");
		case "closed_new_commits": return i18nT("pages.devFleetPage.pr_closed_but_branch_has_newer_commits");
		case "closed_unverified": return i18nT("pages.devFleetPage.pr_closed_but_verification_unavailable_retry");
		case "empty": return i18nT("pages.devFleetPage.no_commits_stale");
		case "merged_dirty": return i18nT("pages.devFleetPage.pr_merged_uncommitted_changes");
		case "fresh": return i18nT("pages.devFleetPage.created_recently");
		case "active": return i18nT("pages.devFleetPage.pr_open_or_unmerged_commits");
		case "merged_new_commits": return i18nT("pages.devFleetPage.pr_merged_but_new_commits_pushed_after_merge");
		case "merged_unverified": return i18nT("pages.devFleetPage.pr_merged_but_verification_unavailable_retry");
		case "dirty_check_failed": return i18nT("pages.devFleetPage.git_status_failed");
		default: return code || "";
	}
}
var PRUNE_STATUS_META = {
	pending: { kind: "idle" },
	verifying: { kind: "spin" },
	stopping_pod: { kind: "spin" },
	removing: { kind: "spin" },
	done: { kind: "done" },
	failed: { kind: "failed" }
};
/**
* Catalog KEY for each prune status's chip label — kept in its own flat table,
* beside PRUNE_STATUS_META (add a status to both).
*
* Keys, not strings: this is module scope, evaluated once at import, so an
* `i18nT()` call here would freeze the boot language. `pruneStatusLabel()` does
* the lookup during render. Flat `Record` of full literal keys indexed inline at
* the `i18nT()` call, because that is the form `scripts/check-i18n-keys.mjs` can
* resolve statically. `removing` / `failed` reuse the keys this page already
* ships for those two words rather than adding duplicates.
*/
var PRUNE_STATUS_LABEL_KEY = {
	pending: "pages.devFleetPage.pending",
	verifying: "pages.devFleetPage.verifying",
	stopping_pod: "pages.devFleetPage.stopping_pod",
	removing: "pages.devFleetPage.removing",
	done: "pages.devFleetPage.removed",
	failed: "pages.devFleetPage.failed"
};
/** Localised chip label for a prune status, falling back to the `pending` copy for
*  the same reason the caller falls back to its meta — the status arrives from the
*  /api/run poll, so an unrecognised value must still render something.
*
*  `hasOwnProperty`, not `in`: a status of `toString` would otherwise resolve to an
*  inherited Object.prototype member and hand a function to i18next. */
function pruneStatusLabel(status) {
	return Object.prototype.hasOwnProperty.call(PRUNE_STATUS_LABEL_KEY, status) ? i18nT(PRUNE_STATUS_LABEL_KEY[status]) : i18nT(PRUNE_STATUS_LABEL_KEY.pending);
}
function fmtElapsed(ms) {
	const s = Math.max(0, Math.floor(ms / 1e3));
	return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
function memColor(current, max) {
	if (current == null || max == null || max <= 0) return "var(--muted)";
	const ratio = current / max;
	if (ratio >= .9) return "var(--danger)";
	if (ratio >= .75) return "var(--warn)";
	return "var(--muted)";
}
/** Whether the host's pods run with no limit enforced (the detached backend). */
var limitsNotEnforced = (b) => b?.backend === "detached";
var STAGE_ORDER = [
	"running",
	"ready",
	"not_built",
	"merged"
];
var prStateOf = (w) => String(w.pr?.state || "").toUpperCase();
/**
* The summary's counts by stage for the place in view. *onHost* is the names of the pods
* that run on the chosen remote host, or `null` for this computer: there a worktree runs
* when its pod runs on that host, and is otherwise ready (the host builds it) or merged.
*/
function countStages(rows, onHost) {
	const out = Object.fromEntries(STAGE_ORDER.map((s) => [s, 0]));
	for (const w of rows) {
		if (!onHost) {
			out[stageOf(w)] += 1;
			continue;
		}
		const local = stageOf({
			...w,
			running: false
		});
		out[onHost.has(w.name) ? "running" : local === "merged" ? "merged" : "ready"] += 1;
	}
	return out;
}
function stageOf(w) {
	if (w.running) return "running";
	if (prStateOf(w) === "MERGED") return "merged";
	return w.has_dist ? "ready" : "not_built";
}
/** 2xx/3xx answers, and 401/403 (serving but auth-gated): the pod is up
*  (pod/runtime_client.py's health() contract; anonymous probes get 403). */
function podHealthy(w) {
	return !!w.health && (w.health >= 200 && w.health < 400 || w.health === 401 || w.health === 403);
}
function prView(w) {
	if (!w.pr) return null;
	const s = prStateOf(w);
	if (s === "MERGED") return "merged";
	if (s === "DRAFT" || w.pr.isDraft) return "draft";
	if (s === "OPEN") return "open";
	if (s === "CLOSED") return "closed";
	return "unknown";
}
var PR_RANK = {
	open: 0,
	draft: 1,
	none: 2,
	unknown: 2,
	closed: 3,
	merged: 4
};
/** Order feature rows for `sortBy`; ties fall back to the name. */
function sortRows(rows, sortBy, compareText) {
	const stageRank = (w) => STAGE_ORDER.indexOf(stageOf(w));
	const prRank = (w) => PR_RANK[prView(w) ?? "none"];
	return [...rows].sort((a, b) => {
		const byName = compareText(a.name, b.name);
		if (sortBy === "name") return byName;
		if (sortBy === "recent") return (b.last_updated_at || 0) - (a.last_updated_at || 0) || byName;
		if (sortBy === "behind") return (b.behind || 0) - (a.behind || 0) || byName;
		return stageRank(a) - stageRank(b) || prRank(a) - prRank(b) || byName;
	});
}
// src/DevFleetPagePrune.tsx
/** The Prune merged review: removable candidates, closed-PR candidates and the kept worktrees an override may force. */
function DevFleetPruneReview({ fleet, pruneDialog, setPruneDialog, pruneSelected, setPruneSelected, pruneForceSelected, setPruneForceSelected, askConfirm, pruneExecute }) {
	const liveWt = fleet?.worktrees?.find((w) => w.is_live);
	const isGuarded = (name) => {
		const wt = fleet?.worktrees?.find((w) => w.name === name);
		return !!(wt?.is_main || wt?.is_live || wt?.is_staged || liveWt && liveWt.name === name);
	};
	const hasForceSelected = pruneForceSelected.size > 0;
	const scratchPaths = (name) => {
		const k = pruneDialog.kept.find((r) => r.name === name);
		if (!k || k.dirty_tracked !== false) return null;
		const paths = k.dirty_untracked_paths ?? [];
		if (!paths.length || paths.length !== k.dirty_untracked) return null;
		return paths;
	};
	const untrackedOnly = (name) => scratchPaths(name) !== null;
	const handleRemove = async () => {
		const regularNames = pruneDialog.candidates.filter((c) => pruneSelected.has(c.name)).map((c) => c.name);
		const forceNames = Array.from(pruneForceSelected);
		const discardPaths = {};
		for (const n of forceNames) {
			const p = scratchPaths(n);
			if (p) discardPaths[n] = p;
		}
		if (forceNames.length > 0) {
			if (!await askConfirm(i18nT("pages.devFleetPage.force_remove_confirm_title"), i18nT("pages.devFleetPage.force_remove_confirm_desc", { count: forceNames.length }), {
				confirmLabel: i18nT("pages.devFleetPage.delete_anyway"),
				danger: true
			})) return;
		}
		pruneExecute(regularNames, forceNames, discardPaths);
	};
	return /* @__PURE__ */ jsx(Modal, {
		open: true,
		onClose: () => setPruneDialog(null),
		title: i18nT("pages.devFleetPage.prune_worktrees"),
		maxWidth: 480,
		footer: /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsx(Btn, {
			onClick: () => setPruneDialog(null),
			children: i18nT("pages.devFleetPage.cancel")
		}), /* @__PURE__ */ jsx(Btn, {
			danger: true,
			onClick: handleRemove,
			children: i18nT("pages.devFleetPage.remove_selected")
		})] }),
		children: /* @__PURE__ */ jsxs("div", {
			style: {
				maxHeight: 360,
				overflowY: "auto"
			},
			children: [
				pruneDialog.candidates.filter((c) => c.code !== "closed").length > 0 && /* @__PURE__ */ jsxs("div", {
					style: { marginBottom: 10 },
					children: [/* @__PURE__ */ jsx("div", {
						style: {
							fontSize: 10,
							letterSpacing: "0.08em",
							color: "var(--muted)",
							textTransform: "uppercase",
							borderBottom: "1px solid var(--border)",
							paddingBottom: 3,
							marginBottom: 4
						},
						children: i18nT("pages.devFleetPage.remove")
					}), pruneDialog.candidates.filter((c) => c.code !== "closed").map((c) => /* @__PURE__ */ jsxs("label", {
						style: {
							display: "flex",
							alignItems: "center",
							gap: 8,
							padding: "4px 0",
							cursor: "pointer"
						},
						children: [
							/* @__PURE__ */ jsx(Checkbox, {
								checked: pruneSelected.has(c.name),
								onChange: (e) => setPruneSelected((prev) => {
									const next = new Set(prev);
									if (e.target.checked) next.add(c.name);
									else next.delete(c.name);
									return next;
								}),
								"aria-label": i18nT("pages.devFleetPage.select", { name: c.name })
							}),
							/* @__PURE__ */ jsx("span", {
								style: {
									fontFamily: "ui-monospace, SF Mono, Menlo, monospace",
									fontSize: 12,
									overflow: "hidden",
									textOverflow: "ellipsis",
									whiteSpace: "nowrap",
									flex: "1 1 auto",
									minWidth: 0
								},
								children: c.name
							}),
							/* @__PURE__ */ jsx("span", {
								style: {
									marginLeft: "auto",
									fontSize: 11,
									color: "var(--muted)",
									whiteSpace: "nowrap",
									flex: "0 1 auto",
									minWidth: 0,
									maxWidth: "min(200px, 55%)",
									overflow: "hidden",
									textOverflow: "ellipsis"
								},
								children: pruneVerdictLabel(c.code)
							})
						]
					}, c.name))]
				}),
				pruneDialog.candidates.filter((c) => c.code === "closed").length > 0 && /* @__PURE__ */ jsxs("div", {
					style: { marginBottom: 10 },
					children: [
						/* @__PURE__ */ jsx("div", {
							style: {
								fontSize: 10,
								letterSpacing: "0.08em",
								color: "var(--warn)",
								textTransform: "uppercase",
								borderBottom: "1px solid var(--border)",
								paddingBottom: 3,
								marginBottom: 4
							},
							children: i18nT("pages.devFleetPage.remove_closed_pr")
						}),
						/* @__PURE__ */ jsx("p", {
							style: {
								fontSize: 11,
								color: "var(--muted)",
								margin: "0 0 6px"
							},
							children: i18nT("pages.devFleetPage.closed_pr_not_on_main_hint")
						}),
						pruneDialog.candidates.filter((c) => c.code === "closed").map((c) => /* @__PURE__ */ jsxs("label", {
							style: {
								display: "flex",
								alignItems: "center",
								gap: 8,
								padding: "4px 0",
								cursor: "pointer"
							},
							children: [
								/* @__PURE__ */ jsx(Checkbox, {
									checked: pruneSelected.has(c.name),
									onChange: (e) => setPruneSelected((prev) => {
										const next = new Set(prev);
										if (e.target.checked) next.add(c.name);
										else next.delete(c.name);
										return next;
									}),
									"aria-label": i18nT("pages.devFleetPage.select", { name: c.name })
								}),
								/* @__PURE__ */ jsx("span", {
									style: {
										fontFamily: "ui-monospace, SF Mono, Menlo, monospace",
										fontSize: 12,
										overflow: "hidden",
										textOverflow: "ellipsis",
										whiteSpace: "nowrap",
										flex: "1 1 auto",
										minWidth: 0
									},
									children: c.name
								}),
								/* @__PURE__ */ jsx("span", {
									style: {
										marginLeft: "auto",
										fontSize: 11,
										color: c.unmerged_commits ? "var(--danger)" : "var(--muted)",
										whiteSpace: "nowrap",
										flex: "0 1 auto",
										minWidth: 0,
										maxWidth: "min(200px, 55%)",
										overflow: "hidden",
										textOverflow: "ellipsis"
									},
									children: c.unmerged_commits ? i18nT("pages.devFleetPage.closed_has_unmerged_commits") : pruneVerdictLabel(c.code)
								})
							]
						}, c.name))
					]
				}),
				pruneDialog.kept.length > 0 && /* @__PURE__ */ jsxs("div", {
					style: { marginBottom: 10 },
					children: [
						/* @__PURE__ */ jsx("div", {
							style: {
								fontSize: 10,
								letterSpacing: "0.08em",
								color: "var(--muted)",
								textTransform: "uppercase",
								borderBottom: "1px solid var(--border)",
								paddingBottom: 3,
								marginBottom: 4
							},
							children: i18nT("pages.devFleetPage.kept")
						}),
						pruneDialog.kept.some((k) => !isGuarded(k.name) && !k.dirty && k.code !== "dirty_check_failed") && /* @__PURE__ */ jsx("p", {
							style: {
								fontSize: 11,
								color: "var(--muted)",
								margin: "0 0 6px"
							},
							children: i18nT("pages.devFleetPage.kept_force_hint")
						}),
						pruneDialog.kept.some((k) => !isGuarded(k.name) && untrackedOnly(k.name)) && /* @__PURE__ */ jsx("p", {
							style: {
								fontSize: 11,
								color: "var(--muted)",
								margin: "0 0 6px"
							},
							children: i18nT("pages.devFleetPage.kept_discard_untracked_hint")
						}),
						pruneDialog.kept.map((k) => {
							const guarded = isGuarded(k.name);
							const scratchOnly = untrackedOnly(k.name);
							const cannotForce = k.code === "dirty_check_failed" || !!k.dirty && !scratchOnly;
							const disabled = guarded || cannotForce;
							const checked = pruneForceSelected.has(k.name);
							return /* @__PURE__ */ jsxs("label", {
								style: {
									display: "flex",
									alignItems: "center",
									gap: 8,
									padding: "4px 0",
									cursor: disabled ? "default" : "pointer",
									opacity: disabled ? .6 : 1
								},
								children: [
									guarded ? /* @__PURE__ */ jsx("span", {
										style: {
											width: 13,
											display: "inline-flex",
											alignItems: "center",
											justifyContent: "center"
										},
										children: /* @__PURE__ */ jsx(ShieldAlert, {
											size: 13,
											style: { color: "var(--muted)" }
										})
									}) : /* @__PURE__ */ jsx(Checkbox, {
										checked,
										disabled: cannotForce,
										onChange: (e) => setPruneForceSelected((prev) => {
											const next = new Set(prev);
											if (e.target.checked) next.add(k.name);
											else next.delete(k.name);
											return next;
										}),
										"aria-label": i18nT("pages.devFleetPage.force_remove", { name: k.name })
									}),
									/* @__PURE__ */ jsx("span", {
										style: {
											fontFamily: "ui-monospace, SF Mono, Menlo, monospace",
											fontSize: 12,
											color: checked ? "var(--danger)" : guarded ? "var(--muted)" : "var(--text)",
											overflow: "hidden",
											textOverflow: "ellipsis",
											whiteSpace: "nowrap",
											flex: "1 1 auto",
											minWidth: 0
										},
										children: k.name
									}),
									/* @__PURE__ */ jsxs("span", {
										style: {
											marginLeft: "auto",
											fontSize: 11,
											color: "var(--muted)",
											whiteSpace: "nowrap",
											flex: "0 1 auto",
											minWidth: 0,
											overflow: "hidden",
											textOverflow: "ellipsis",
											maxWidth: "min(200px, 55%)"
										},
										title: scratchOnly ? (k.dirty_untracked_paths ?? []).join(", ") : pruneVerdictLabel(k.code),
										children: [guarded && i18nT("pages.devFleetPage.protected_worktree"), !guarded && (scratchOnly ? (k.dirty_untracked_paths ?? []).join(", ") : pruneVerdictLabel(k.code))]
									})
								]
							}, k.name);
						}),
						hasForceSelected && /* @__PURE__ */ jsx("p", {
							style: {
								fontSize: 11,
								color: "var(--danger)",
								margin: "6px 0 0"
							},
							children: i18nT("pages.devFleetPage.force_remove_warning")
						})
					]
				}),
				pruneDialog.candidates.length === 0 && !pruneDialog.kept.length && /* @__PURE__ */ jsx("p", {
					style: {
						fontSize: 12,
						color: "var(--muted)"
					},
					children: i18nT("pages.devFleetPage.no_candidates_found")
				}),
				/* @__PURE__ */ jsx("p", {
					style: {
						fontSize: 11,
						color: "var(--muted)",
						margin: "8px 0 0"
					},
					children: i18nT("pages.devFleetPage.removes_worktrees_and_stops_pods_cannot_be_undon")
				})
			]
		})
	});
}
/** The prune progress checklist, one row per selected worktree. */
function DevFleetPruneProgress({ pruneProgress, setPruneProgress }) {
	const pruneDone = pruneProgress != null && !pruneProgress.running;
	return /* @__PURE__ */ jsx(Modal, {
		open: true,
		onClose: () => {
			if (pruneDone) setPruneProgress(null);
		},
		title: pruneDone ? i18nT("pages.devFleetPage.prune_complete") : i18nT("pages.devFleetPage.pruning_worktrees"),
		maxWidth: 460,
		footer: pruneDone ? /* @__PURE__ */ jsx(Btn, {
			onClick: () => setPruneProgress(null),
			children: i18nT("pages.devFleetPage.close")
		}) : void 0,
		children: /* @__PURE__ */ jsxs("div", {
			style: { fontSize: 12 },
			children: [/* @__PURE__ */ jsxs("div", {
				style: {
					fontWeight: 600,
					marginBottom: 8
				},
				children: [
					pruneDone ? i18nT("pages.devFleetPage.finished") : i18nT("pages.devFleetPage.removing"),
					" ",
					pruneProgress.done,
					"/",
					pruneProgress.total
				]
			}), /* @__PURE__ */ jsx("div", {
				role: "list",
				style: {
					display: "flex",
					flexDirection: "column",
					maxHeight: 320,
					overflowY: "auto"
				},
				children: pruneProgress.names.map((nm) => {
					const it = pruneProgress.items[nm] || {
						status: "pending",
						error: null
					};
					const meta = PRUNE_STATUS_META[it.status] || PRUNE_STATUS_META.pending;
					return /* @__PURE__ */ jsxs("div", {
						role: "listitem",
						"data-testid": `prune-item-${nm}`,
						"data-status": it.status,
						style: {
							display: "flex",
							alignItems: "center",
							gap: 8,
							padding: "3px 0",
							borderBottom: "1px solid var(--border)"
						},
						children: [
							/* @__PURE__ */ jsx("span", {
								style: {
									width: 14,
									display: "inline-flex",
									alignItems: "center",
									justifyContent: "center",
									flexShrink: 0
								},
								children: meta.kind === "spin" ? /* @__PURE__ */ jsx(LoaderCircle, {
									size: 12,
									className: "lucide-inline animate-spin",
									style: { color: "var(--muted)" }
								}) : meta.kind === "done" ? /* @__PURE__ */ jsx(Check, {
									size: 13,
									style: { color: "var(--ok)" }
								}) : meta.kind === "failed" ? /* @__PURE__ */ jsx(X, {
									size: 13,
									style: { color: "var(--danger)" }
								}) : /* @__PURE__ */ jsx("span", { style: {
									width: 6,
									height: 6,
									borderRadius: "50%",
									background: "var(--muted)",
									opacity: .4
								} })
							}),
							/* @__PURE__ */ jsx("span", {
								style: {
									fontFamily: "ui-monospace, SF Mono, Menlo, monospace",
									fontSize: 12,
									overflow: "hidden",
									textOverflow: "ellipsis",
									whiteSpace: "nowrap",
									flexShrink: 0,
									maxWidth: 200
								},
								children: nm
							}),
							/* @__PURE__ */ jsxs("span", {
								style: {
									marginLeft: "auto",
									display: "inline-flex",
									alignItems: "center",
									gap: 6,
									minWidth: 0,
									paddingLeft: 8
								},
								children: [
									it.status === "failed" && it.error && /* @__PURE__ */ jsx(ErrorNotice, {
										message: it.error,
										variant: "inline",
										askAgent: true,
										className: "min-w-0",
										testId: `prune-item-error-${nm}`
									}),
									it.status === "done" && it.code ? /* @__PURE__ */ jsx("span", {
										className: "dfl-note",
										"data-testid": `prune-item-note-${nm}`,
										children: codeSentence(it.code)
									}) : null,
									/* @__PURE__ */ jsx(Badge, {
										variant: meta.kind === "done" ? "ok" : meta.kind === "failed" ? "err" : "muted",
										className: "text-[10.5px] px-1.5 py-0",
										children: pruneStatusLabel(it.status)
									})
								]
							})
						]
					}, nm);
				})
			})]
		})
	});
}
// src/host/overlay.tsx
function OverlayPortal({ children }) {
	return createPortal(children, document.body);
}
// src/host/keyboard.ts
/**
* Keyboard helpers the built-in page took from the dashboard's own hooks
* (`hooks/useImeGuard`, `hooks/useMenuKeyboard`, `hooks/useDialogFocusTrap`).
* A bundle cannot import those, and the App SDK exports only `useImeGuard`, so the
* parts the page uses are copied here with the same behaviour. The dashboard's
* "crew overlay hidden" signal has no bundle-side equivalent; a page an app hosts
* is never under that overlay, so the hooks run whenever they are enabled.
*/
var POST_COMPOSITION_MS = 50;
var HANGUL = /[\uAC00-\uD7A3\u1100-\u11FF\u3130-\u318F]$/;
/** True from compositionstart until 50 ms after compositionend (Hangul: at once). */
function createImeLatch() {
	let latched = false;
	let timer;
	return {
		onCompositionStart() {
			clearTimeout(timer);
			latched = true;
		},
		onCompositionEnd(data) {
			if (data && HANGUL.test(data)) {
				clearTimeout(timer);
				latched = false;
				return;
			}
			latched = true;
			timer = setTimeout(() => {
				latched = false;
			}, POST_COMPOSITION_MS);
		},
		isLatched: () => latched,
		reset() {
			clearTimeout(timer);
			latched = false;
		},
		claimKey(e) {
			if (!(latched || e.isComposing || e.keyCode === 229)) return true;
			if (!e.isComposing && e.keyCode !== 229) e.preventDefault();
			e.stopPropagation();
			return false;
		}
	};
}
/** A latch fed by document-level composition events while `enabled`. */
function useDocumentImeLatch(enabled = true) {
	const latchRef = useRef();
	if (!latchRef.current) latchRef.current = createImeLatch();
	const latch = latchRef.current;
	useEffect(() => {
		if (!enabled) return;
		latch.reset();
		const onCompositionStart = () => latch.onCompositionStart();
		const onCompositionEnd = () => latch.onCompositionEnd();
		const onRecover = () => latch.reset();
		document.addEventListener("compositionstart", onCompositionStart, true);
		document.addEventListener("compositionend", onCompositionEnd, true);
		document.addEventListener("focusout", onRecover, true);
		return () => {
			document.removeEventListener("compositionstart", onCompositionStart, true);
			document.removeEventListener("compositionend", onCompositionEnd, true);
			document.removeEventListener("focusout", onRecover, true);
			latch.reset();
		};
	}, [enabled, latch]);
	return latch;
}
/** Arrow/Home/End roving focus and Tab wrap for a menu. True when the key was handled. */
function handleMenuKeydown(e, getItems, imeLatch) {
	if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Home" || e.key === "End") {
		if (e.altKey || e.ctrlKey || e.metaKey) return false;
		const focusable = getItems();
		if (focusable.length === 0) return false;
		if (!imeLatch.claimKey(e)) return true;
		e.preventDefault();
		if (e.key === "Home") {
			focusable[0].focus();
			return true;
		}
		if (e.key === "End") {
			focusable[focusable.length - 1].focus();
			return true;
		}
		const idx = focusable.indexOf(document.activeElement);
		focusable[idx === -1 ? e.key === "ArrowDown" ? 0 : focusable.length - 1 : (idx + (e.key === "ArrowDown" ? 1 : -1) + focusable.length) % focusable.length].focus();
		return true;
	}
	if (e.key !== "Tab") return false;
	const focusable = getItems();
	if (focusable.length === 0) return false;
	const first = focusable[0];
	const last = focusable[focusable.length - 1];
	if (e.shiftKey && document.activeElement === first) {
		if (!imeLatch.claimKey(e)) return true;
		e.preventDefault();
		last.focus();
		return true;
	}
	if (!e.shiftKey && document.activeElement === last) {
		if (!imeLatch.claimKey(e)) return true;
		e.preventDefault();
		first.focus();
		return true;
	}
	return false;
}
var FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex=\"-1\"])";
var nextTrapOrder = 0;
var armedTabTraps = /* @__PURE__ */ new Set();
var newestArmedTrap = () => Math.max(-1, ...armedTabTraps);
/** Focus the first control, close on Escape, and keep Tab inside `containerRef`. */
function useDialogFocusTrap(containerRef, onEscape, { enabled = true, handleEscape = true, restoreFocus = true } = {}) {
	useEffect(() => {
		const restoreTo = restoreFocus ? document.activeElement : null;
		(Array.from(containerRef.current?.querySelectorAll(FOCUSABLE) ?? []).find((el) => el.tabIndex >= 0) ?? containerRef.current)?.focus({ preventScroll: true });
		return () => restoreTo?.focus?.({ preventScroll: true });
	}, [containerRef, restoreFocus]);
	const imeLatch = useDocumentImeLatch(enabled);
	const mountOrderRef = useRef(0);
	useLayoutEffect(() => {
		mountOrderRef.current = ++nextTrapOrder;
	}, []);
	useLayoutEffect(() => {
		if (!enabled) return;
		const order = mountOrderRef.current;
		armedTabTraps.add(order);
		const onKey = (e) => {
			if (e.key === "Escape" && handleEscape) {
				if (!imeLatch.claimKey(e)) return;
				onEscape();
				return;
			}
			const container = containerRef.current;
			if (e.key !== "Tab" || !container) return;
			if (newestArmedTrap() !== order) return;
			const items = Array.from(container.querySelectorAll(FOCUSABLE)).filter((el) => el.offsetParent !== null && el.tabIndex >= 0);
			if (!items.length) return;
			const firstEl = items[0];
			const lastEl = items[items.length - 1];
			const active = document.activeElement;
			const wrapsForward = !e.shiftKey && active === lastEl;
			const wrapsBackward = e.shiftKey && (active === firstEl || active === container);
			const refocuses = !wrapsForward && !wrapsBackward && !container.contains(active);
			if (!wrapsForward && !wrapsBackward && !refocuses) return;
			if (!imeLatch.claimKey(e)) return;
			e.preventDefault();
			(wrapsBackward ? lastEl : firstEl).focus();
		};
		window.addEventListener("keydown", onKey, true);
		return () => {
			window.removeEventListener("keydown", onKey, true);
			armedTabTraps.delete(order);
		};
	}, [
		containerRef,
		onEscape,
		enabled,
		handleEscape,
		imeLatch
	]);
}
// src/DevFleetPageMenus.tsx
/**
* The row controls the Dev Fleet page shares: the portaled row-actions menu
* (`MenuBtn`) and the confirm-on-click button with its popover (`ConfirmBtn`).
*/
var MENU_GAP = 6;
var MENU_MARGIN = 8;
var MENU_ITEM_H = 32;
var MENU_PAD = 8;
function MenuBtn({ items, trigger, busy, testId }) {
	const [open, setOpen] = useState(false);
	useCallback(() => setOpen(false), []);
	const [rect, setRect] = useState(null);
	const triggerRef = useRef(null);
	const menuRef = useRef(null);
	const itemRefs = useRef([]);
	const visible = items.filter(Boolean);
	const imeLatch = useDocumentImeLatch(open);
	const close = useCallback(() => {
		setOpen(false);
		triggerRef.current?.focus();
	}, []);
	const focusableItems = useCallback(() => itemRefs.current.filter((el, i) => !visible[i]?.disabled && el), [visible]);
	useEffect(() => {
		if (!open) return;
		focusableItems()[0]?.focus();
		const onDown = (e) => {
			const t = e.target;
			if (!triggerRef.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false);
		};
		const onKey = (e) => {
			if (e.key === "Escape") {
				if (!imeLatch.claimKey(e)) return;
				close();
				return;
			}
			handleMenuKeydown(e, focusableItems, imeLatch);
		};
		const onScrollOrResize = () => {
			if (menuRef.current?.contains(document.activeElement)) triggerRef.current?.focus({ preventScroll: true });
			setOpen(false);
		};
		document.addEventListener("mousedown", onDown);
		document.addEventListener("keydown", onKey);
		window.addEventListener("scroll", onScrollOrResize, true);
		window.addEventListener("resize", onScrollOrResize);
		return () => {
			document.removeEventListener("mousedown", onDown);
			document.removeEventListener("keydown", onKey);
			window.removeEventListener("scroll", onScrollOrResize, true);
			window.removeEventListener("resize", onScrollOrResize);
		};
	}, [
		open,
		close,
		imeLatch
	]);
	const toggle = () => {
		if (!open && triggerRef.current) setRect(triggerRef.current.getBoundingClientRect());
		setOpen((o) => !o);
	};
	const estH = visible.length * MENU_ITEM_H + MENU_PAD;
	const spaceBelow = rect ? window.innerHeight - rect.bottom - MENU_GAP : 0;
	const spaceAbove = rect ? rect.top - MENU_GAP : 0;
	const openUp = !!rect && spaceBelow < estH + MENU_MARGIN && spaceAbove > spaceBelow;
	const avail = Math.max(80, (openUp ? spaceAbove : spaceBelow) - MENU_MARGIN);
	const posStyle = rect ? {
		position: "fixed",
		right: Math.max(MENU_MARGIN, window.innerWidth - rect.right),
		...openUp ? { bottom: window.innerHeight - rect.top + MENU_GAP } : { top: rect.bottom + MENU_GAP },
		maxHeight: avail
	} : { position: "fixed" };
	return /* @__PURE__ */ jsxs("span", {
		style: { display: "inline-flex" },
		children: [trigger ? /* @__PURE__ */ jsx(Btn, {
			ref: triggerRef,
			onClick: toggle,
			"aria-haspopup": "menu",
			"aria-expanded": open,
			"aria-busy": busy,
			"data-testid": testId,
			children: trigger
		}) : /* @__PURE__ */ jsx(Btn, {
			ref: triggerRef,
			onClick: toggle,
			title: i18nT("pages.devFleetPage.more_actions"),
			"aria-label": i18nT("pages.devFleetPage.more_actions"),
			"aria-haspopup": "menu",
			"aria-expanded": open,
			"aria-busy": busy,
			"data-testid": testId,
			children: /* @__PURE__ */ jsx(Ellipsis, {
				size: 15,
				className: "lucide-inline"
			})
		}), open && rect && /* @__PURE__ */ jsx(OverlayPortal, { children: /* @__PURE__ */ jsx("div", {
			ref: menuRef,
			role: "menu",
			"aria-label": i18nT("pages.devFleetPage.more_actions"),
			"data-placement": openUp ? "up" : "down",
			style: {
				...posStyle,
				zIndex: 4e3,
				overflowY: "auto",
				background: "var(--card)",
				border: "1px solid var(--border)",
				borderRadius: 10,
				padding: 4,
				minWidth: 168,
				boxShadow: "0 8px 24px rgba(0,0,0,0.45)"
			},
			children: visible.map((item, i) => /* @__PURE__ */ jsxs(Clickable, {
				ref: (el) => {
					itemRefs.current[i] = el;
				},
				onClick: () => {
					close();
					item.onClick();
				},
				disabled: !!item.disabled,
				title: item.hint,
				"data-testid": item.testId,
				style: {
					display: "flex",
					alignItems: "center",
					gap: 8,
					width: "100%",
					textAlign: "left",
					background: "none",
					border: "none",
					borderRadius: 7,
					padding: "7px 10px",
					fontSize: 12,
					color: item.danger ? "var(--danger)" : "var(--text)",
					cursor: item.disabled ? "default" : "pointer",
					opacity: item.disabled ? .5 : 1
				},
				children: [item.icon || null, item.label]
			}, "mi" + i))
		}) })]
	});
}
var CONFIRM_W = 264;
/**
* The popover half of ConfirmBtn, split into a component of its own so it
* MOUNTS when the popover opens. That is what makes the shared dialog contract
* usable here: `useDialogFocusTrap`'s focus effects key on MOUNT, and
* ConfirmBtn itself is a persistent component — a hook call up there would run
* the focus effect once at page load against a null container.
*
* The trap owns Escape, the boundary-Tab ring, and the IME latch that guards
* both, so this surface no longer spells its own (#5542). Two pieces stay with
* the host because they are the host's own semantics: WHERE the popover sits
* (portal + flip geometry) and WHAT dismissal means (`onCancel` returns focus
* to the trigger).
*/
function ConfirmPopover({ popRef, title, desc, confirmLabel, posStyle, openUp, onCancel, onConfirm }) {
	useDialogFocusTrap(popRef, onCancel, { restoreFocus: false });
	return /* @__PURE__ */ jsxs("div", {
		ref: popRef,
		role: "dialog",
		"aria-modal": "true",
		"aria-label": title,
		"data-placement": openUp ? "up" : "down",
		style: {
			...posStyle,
			zIndex: 4e3,
			overflowY: "auto",
			background: "var(--card)",
			border: "1px solid var(--border)",
			borderRadius: 10,
			padding: "10px 12px",
			width: CONFIRM_W,
			boxShadow: "0 8px 24px rgba(0,0,0,0.45)",
			textAlign: "left"
		},
		children: [
			/* @__PURE__ */ jsx("div", {
				style: {
					fontSize: 12.5,
					fontWeight: 600,
					marginBottom: 4
				},
				children: title
			}),
			/* @__PURE__ */ jsx("div", {
				style: {
					fontSize: 11.5,
					color: "var(--muted)",
					lineHeight: 1.5,
					marginBottom: 9
				},
				children: desc
			}),
			/* @__PURE__ */ jsxs("div", {
				style: {
					display: "flex",
					gap: 8,
					justifyContent: "flex-end"
				},
				children: [/* @__PURE__ */ jsx(Btn, {
					onClick: onCancel,
					children: i18nT("pages.devFleetPage.cancel")
				}), /* @__PURE__ */ jsx(Btn, {
					primary: true,
					onClick: onConfirm,
					children: confirmLabel || i18nT("pages.devFleetPage.start")
				})]
			})
		]
	});
}
function ConfirmBtn({ title, desc, confirmLabel, onConfirm, btn, children }) {
	const [open, setOpen] = useState(false);
	const [rect, setRect] = useState(null);
	const triggerRef = useRef(null);
	const popRef = useRef(null);
	const close = useCallback(() => {
		setOpen(false);
		triggerRef.current?.focus();
	}, []);
	useEffect(() => {
		if (!open) return;
		const onDown = (e) => {
			const t = e.target;
			if (!triggerRef.current?.contains(t) && !popRef.current?.contains(t)) setOpen(false);
		};
		const onScrollOrResize = () => setOpen(false);
		document.addEventListener("mousedown", onDown);
		window.addEventListener("scroll", onScrollOrResize, true);
		window.addEventListener("resize", onScrollOrResize);
		return () => {
			document.removeEventListener("mousedown", onDown);
			window.removeEventListener("scroll", onScrollOrResize, true);
			window.removeEventListener("resize", onScrollOrResize);
		};
	}, [open]);
	const toggle = () => {
		if (!open && triggerRef.current) setRect(triggerRef.current.getBoundingClientRect());
		setOpen((o) => !o);
	};
	const spaceBelow = rect ? window.innerHeight - rect.bottom - MENU_GAP : 0;
	const spaceAbove = rect ? rect.top - MENU_GAP : 0;
	const openUp = !!rect && spaceBelow < 188 && spaceAbove > spaceBelow;
	const avail = Math.max(80, (openUp ? spaceAbove : spaceBelow) - MENU_MARGIN);
	const posStyle = rect ? {
		position: "fixed",
		right: Math.max(MENU_MARGIN, window.innerWidth - rect.right),
		...openUp ? { bottom: window.innerHeight - rect.top + MENU_GAP } : { top: rect.bottom + MENU_GAP },
		maxHeight: avail
	} : { position: "fixed" };
	return /* @__PURE__ */ jsxs("span", {
		style: { display: "inline-flex" },
		children: [/* @__PURE__ */ jsx(Btn, {
			ref: triggerRef,
			...btn || {},
			onClick: toggle,
			"aria-haspopup": "dialog",
			"aria-expanded": open,
			children
		}), open && rect && /* @__PURE__ */ jsx(OverlayPortal, { children: /* @__PURE__ */ jsx(ConfirmPopover, {
			popRef,
			title,
			desc,
			confirmLabel,
			posStyle,
			openUp,
			onCancel: close,
			onConfirm: () => {
				close();
				onConfirm();
			}
		}) })]
	});
}
// src/devFleetReason.tsx
/**
* Captured CLI output as a reason on the page: one plain sentence, the rest behind a
* Details disclosure that is closed by default and selectable.
*
* The same rule as the backend's `cli_text`: a logger record (an optional time, a level
* word, a logger name and a colon) is dropped wherever it appears; when the CLI's own
* `pod: <message>` refusal line is there, the reason starts from it, without its prefix.
* The backend already strips these at the source; the page applies the rule again so
* text from an older backend, or from anything else that relays output, reads the same.
*/
var LEVELS = "(?:TRACE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|CRITICAL|FATAL)";
var TIME = "(?:\\[?\\d{4}-\\d{2}-\\d{2}[T ]\\d{2}:\\d{2}(?::\\d{2}(?:[.,]\\d+)?)?(?:Z|[+-]\\d{2}:?\\d{2})?\\]?|\\[?\\d{2}:\\d{2}:\\d{2}(?:[.,]\\d+)?\\]?)";
var LOGGER = "[A-Za-z_][\\w.\\-]*(?:\\[\\d+\\])?";
var RECORDS = [
	new RegExp(`^\\s*(?:${TIME}\\s+)?\\[?${LEVELS}\\]?\\s+${LOGGER}\\s*[:\\-]\\s`),
	new RegExp(`^\\s*${TIME}\\s+(?:-\\s+)?${LOGGER}\\s+-\\s+${LEVELS}\\s+-\\s`),
	new RegExp(`^\\s*${LEVELS}:${LOGGER}:`),
	new RegExp(`^\\s*${TIME}\\s+\\[?${LEVELS}\\]?\\b`)
];
var REFUSAL = /^\s*pod:\s+/;
var MAX_SENTENCE = 300;
/** Whether a line is a logger record, by its shape alone. */
var isLogRecord = (line) => RECORDS.some((r) => r.test(line));
/** The reason without logger records, from the CLI's `pod:` line when there is one. */
function cleanReason(text) {
	if (!text) return "";
	let lines = text.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim() && !isLogRecord(l));
	const at = lines.findIndex((l) => REFUSAL.test(l));
	if (at >= 0) {
		lines = lines.slice(at);
		lines[0] = lines[0].replace(REFUSAL, "");
	}
	return lines.join("\n").trim();
}
/** `{summary, details}`: the first sentence, and the whole reason when it says more. */
function splitReason(text, max = MAX_SENTENCE) {
	const whole = cleanReason(text);
	if (!whole) return {
		summary: "",
		details: ""
	};
	const m = /[.!?](?=\s+\S)|\n/.exec(whole);
	let summary = (m ? whole.slice(0, m.index + (whole[m.index] === "\n" ? 0 : 1)) : whole).trim();
	if (summary.length > max) summary = shorten(summary, max);
	return {
		summary,
		details: whole === summary ? "" : whole
	};
}
/**
* A first "sentence" longer than *max* (a cloud error often joins its clauses with
* ": " and never ends one): cut at the last clause mark before *max*, else at a word,
* with an ellipsis. The whole text stays in Details.
*/
function shorten(sentence, max) {
	const head = sentence.slice(0, max - 1);
	const clause = Math.max(head.lastIndexOf(": "), head.lastIndexOf("; "), head.lastIndexOf(" - "), head.lastIndexOf(", "));
	const word = head.lastIndexOf(" ");
	const at = clause > max / 3 ? clause : word > max / 2 ? word : head.length;
	return head.slice(0, at).replace(/[\s:;,.-]+$/, "") + "…";
}
/** A reason's first sentence, for a toast or a one-line slot. */
var reasonSummary = (text, max = MAX_SENTENCE) => splitReason(text, max).summary;
/** One sentence, and a closed, selectable Details disclosure with the rest. */
function ReasonText({ text, testId, render }) {
	const { summary, details } = splitReason(text);
	if (!summary) return null;
	return /* @__PURE__ */ jsxs("span", {
		className: "dfl-reason",
		"data-testid": testId,
		children: [/* @__PURE__ */ jsx("span", {
			"data-testid": testId ? `${testId}-summary` : void 0,
			children: render ? render(summary) : summary
		}), details ? /* @__PURE__ */ jsxs("details", {
			className: "dfl-details",
			"data-testid": testId ? `${testId}-details` : void 0,
			children: [/* @__PURE__ */ jsx("summary", { children: i18nT("pages.devFleetPage.reason_details") }), /* @__PURE__ */ jsx("pre", {
				className: "dfl-details-pre",
				children: details
			})]
		}) : null]
	});
}
/**
* Why a pod on a host failed: one short sentence, and Kiro Crew's own error with the
* host job's log tail as Details. A job Kiro Crew judged dead or stuck reads in the
* reader's language; any other failure is its own first sentence.
*/
function remoteFailureReason(s) {
	const error = cleanReason(s.error);
	const summary = codeSentence(s.failureKind) || splitReason(error).summary;
	const details = [error, s.logTail.trim()].filter(Boolean).join("\n\n");
	return {
		summary,
		details: details === summary ? "" : details
	};
}
/**
* A row action's toast. Pods, worktrees and the live target belong to the computer, so
* an answer that says something else already did it (`already_running`, a stage another
* tab changed) is an ordinary outcome and reads as info, never as a failure this page
* caused. A refusal with a code the page knows reads in the reader's language.
*/
function outcomeToast(r, okText, failText) {
	const own = codeSentence(r?.code);
	if (own && (r?.ok || ELSEWHERE_CODES.has(String(r?.code)))) return {
		text: own,
		type: "info"
	};
	if (r?.ok) return {
		text: okText,
		type: "success"
	};
	return {
		text: own || reasonSummary(r?.error) || failText,
		type: "error"
	};
}
// src/DevFleetPageRow.tsx
/**
* One worktree row's parts: its action buttons, the Pull+Build and provision
* steppers, the running pod's readout, the provision log panel and the
* expanded detail panel. `DevFleetPageList.tsx` lays them out.
*/
function ProvLogPre({ lines, streaming }) {
	const ref = useRef(null);
	useEffect(() => {
		if (streaming && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
	}, [lines, streaming]);
	return /* @__PURE__ */ jsx("pre", {
		ref,
		className: "dfl-log",
		children: filterStepMarkers(lines).join("\n") || i18nT("pages.devFleetPage.no_output_yet")
	});
}
function iconLabel(icon, label) {
	return /* @__PURE__ */ jsxs("span", {
		style: {
			display: "inline-flex",
			alignItems: "center",
			gap: 5
		},
		children: [icon, label]
	});
}
function PodReadout({ r }) {
	if (!r) return null;
	const parts = [];
	const chip = {
		fontVariantNumeric: "tabular-nums",
		fontFamily: "ui-monospace, SF Mono, Menlo, monospace"
	};
	if (r.mem_current != null) {
		const label = r.mem_max != null ? fmtBytes(r.mem_current) + " / " + fmtBytes(r.mem_max) : fmtBytes(r.mem_current);
		parts.push(/* @__PURE__ */ jsx("span", {
			style: {
				...chip,
				color: memColor(r.mem_current, r.mem_max)
			},
			title: i18nT("pages.devFleetPage.pod_memory_of_ceiling"),
			children: label
		}, "mem"));
	}
	if (r.cpu_pct != null) parts.push(/* @__PURE__ */ jsx("span", {
		style: chip,
		title: i18nT("pages.devFleetPage.pod_cpu_usage"),
		children: fmtPercent(r.cpu_pct / 100, { maximumFractionDigits: 1 })
	}, "cpu"));
	if (r.tasks != null) parts.push(/* @__PURE__ */ jsx("span", {
		style: chip,
		title: i18nT("pages.devFleetPage.pod_task_count"),
		children: i18nT("pages.devFleetPage.pod_task_chip", {
			count: r.tasks,
			n: fmtNumber$1(r.tasks)
		})
	}, "tasks"));
	if (parts.length === 0) return null;
	return /* @__PURE__ */ jsx("span", {
		style: {
			display: "inline-flex",
			alignItems: "center",
			gap: 8,
			fontSize: 11,
			color: "var(--muted)",
			flexShrink: 1,
			minWidth: 0,
			maxWidth: "min(340px, 45%)",
			overflow: "hidden",
			whiteSpace: "nowrap"
		},
		children: parts.map((p, i) => /* @__PURE__ */ jsxs("span", {
			style: {
				display: "inline-flex",
				alignItems: "center",
				gap: 8
			},
			children: [i > 0 ? /* @__PURE__ */ jsx("span", {
				style: { opacity: .4 },
				children: "·"
			}) : null, p]
		}, i))
	});
}
/** The PR state badge's word. Literal keys so the catalog gates see each one;
*  a state GitHub adds later still shows, lowercased, as it did before. */
var PR_STATE_LABEL = {
	OPEN: () => i18nT("pages.devFleetPage.pr_state_open"),
	MERGED: () => i18nT("pages.devFleetPage.pr_state_merged"),
	CLOSED: () => i18nT("pages.devFleetPage.pr_state_closed")
};
var prStateLabel = (state) => PR_STATE_LABEL[state ?? ""]?.() ?? (state || "").toLowerCase();
function DetailPanel({ w, d, busy, refreshing, onRemove, onLoadLogs, logs, logsLoading }) {
	const mono = {
		fontFamily: "ui-monospace, SF Mono, Menlo, monospace",
		fontSize: 11.5
	};
	const mutedSm = {
		fontSize: 11,
		color: "var(--muted)",
		lineHeight: 1.6
	};
	const [logsOpen, setLogsOpen] = useState(false);
	return /* @__PURE__ */ jsxs("div", {
		style: {
			display: "flex",
			flexDirection: "column",
			gap: 6
		},
		children: [
			/* @__PURE__ */ jsxs("div", {
				style: mutedSm,
				children: [
					i18nT("pages.devFleetPage.branch"),
					" ",
					/* @__PURE__ */ jsx("span", {
						style: {
							...mono,
							color: "var(--text)"
						},
						children: d.branch || "?"
					})
				]
			}),
			d.pr ? /* @__PURE__ */ jsxs("div", {
				style: mutedSm,
				children: [
					i18nT("pages.devFleetPage.pr"),
					" ",
					/* @__PURE__ */ jsxs("a", {
						href: d.pr.url || "#",
						target: "_blank",
						rel: "noopener noreferrer",
						title: d.pr.title || void 0,
						style: { color: "var(--accent)" },
						children: [
							"#",
							d.pr.number || "?",
							d.pr.title ? " — " + d.pr.title : ""
						]
					}),
					" ",
					/* @__PURE__ */ jsx(Badge, {
						variant: d.pr.state === "MERGED" ? "aim" : d.pr.state === "OPEN" ? "ok" : "warn",
						children: prStateLabel(d.pr.state)
					})
				]
			}) : null,
			d.summary ? /* @__PURE__ */ jsxs("div", {
				style: mutedSm,
				children: [
					i18nT("pages.devFleetPage.purpose"),
					" ",
					/* @__PURE__ */ jsx("span", {
						style: { color: "var(--text)" },
						children: d.summary
					})
				]
			}) : null,
			d.issues?.length > 0 ? /* @__PURE__ */ jsxs("div", {
				style: mutedSm,
				children: [
					i18nT("pages.devFleetPage.issues"),
					" ",
					d.issues.map((it, i) => it.url ? /* @__PURE__ */ jsxs("a", {
						href: it.url,
						target: "_blank",
						rel: "noopener noreferrer",
						style: {
							color: "var(--accent)",
							marginRight: 8
						},
						children: ["#", it.number]
					}, i) : /* @__PURE__ */ jsxs("span", {
						style: {
							color: "var(--text)",
							marginRight: 8
						},
						children: ["#", it.number]
					}, i))
				]
			}) : null,
			d.tickets?.length > 0 ? /* @__PURE__ */ jsxs("div", {
				style: mutedSm,
				children: [
					i18nT("pages.devFleetPage.tickets"),
					" ",
					d.tickets.map((t, i) => t.url ? /* @__PURE__ */ jsx("a", {
						href: t.url,
						target: "_blank",
						rel: "noopener noreferrer",
						style: {
							color: "var(--accent)",
							marginRight: 8
						},
						children: t.id
					}, i) : /* @__PURE__ */ jsx("span", {
						style: {
							color: "var(--text)",
							marginRight: 8
						},
						children: t.id
					}, i))
				]
			}) : null,
			d.design_docs?.length > 0 ? /* @__PURE__ */ jsxs("div", {
				style: mutedSm,
				children: [/* @__PURE__ */ jsxs("span", {
					style: {
						display: "inline-flex",
						alignItems: "center",
						gap: 4
					},
					children: [
						/* @__PURE__ */ jsx(FileText, {
							size: 11,
							className: "lucide-inline"
						}),
						" ",
						i18nT("pages.devFleetPage.design_docs")
					]
				}), /* @__PURE__ */ jsx("ul", {
					style: {
						margin: "2px 0 0 16px",
						padding: 0,
						listStyle: "none"
					},
					children: d.design_docs.map((doc, i) => /* @__PURE__ */ jsx("li", {
						style: mono,
						children: doc
					}, i))
				})]
			}) : null,
			d.commits?.length > 0 ? /* @__PURE__ */ jsxs("div", {
				style: mutedSm,
				children: [/* @__PURE__ */ jsxs("span", {
					style: {
						display: "inline-flex",
						alignItems: "center",
						gap: 4
					},
					children: [
						/* @__PURE__ */ jsx(GitCommit, {
							size: 11,
							className: "lucide-inline"
						}),
						" ",
						i18nT("pages.devFleetPage.commits")
					]
				}), /* @__PURE__ */ jsx("ul", {
					style: {
						margin: "2px 0 0 16px",
						padding: 0,
						listStyle: "none"
					},
					children: d.commits.map((c, i) => /* @__PURE__ */ jsxs("li", {
						style: {
							...mono,
							display: "flex",
							gap: 8
						},
						children: [
							/* @__PURE__ */ jsx("span", {
								style: {
									color: "var(--accent)",
									flexShrink: 0
								},
								children: c.hash
							}),
							/* @__PURE__ */ jsx("span", {
								style: {
									flex: 1,
									overflow: "hidden",
									textOverflow: "ellipsis",
									whiteSpace: "nowrap"
								},
								children: c.subject
							}),
							/* @__PURE__ */ jsx("span", {
								style: {
									color: "var(--muted)",
									flexShrink: 0
								},
								children: c.when
							})
						]
					}, i))
				})]
			}) : null,
			d.disk_mb != null ? /* @__PURE__ */ jsxs("div", {
				style: mutedSm,
				children: [
					i18nT("pages.devFleetPage.disk"),
					" ",
					fmtUnit(d.disk_mb, "megabyte", { maximumFractionDigits: 0 })
				]
			}) : null,
			d.pod_running && d.pod_port ? /* @__PURE__ */ jsxs("div", {
				style: mutedSm,
				"data-testid": `fleet-pod-port-${w.name}`,
				children: [i18nT("pages.devFleetPage.pod_running_on"), d.pod_port]
			}) : null,
			w.pod_resources ? /* @__PURE__ */ jsxs("div", {
				style: {
					...mutedSm,
					display: "flex",
					flexDirection: "column",
					gap: 2
				},
				children: [
					w.pod_resources.mem_current != null ? /* @__PURE__ */ jsx("div", {
						style: {
							...mono,
							color: memColor(w.pod_resources.mem_current, w.pod_resources.mem_max)
						},
						children: i18nT("pages.devFleetPage.pod_memory", { value: w.pod_resources.mem_max != null ? fmtBytes(w.pod_resources.mem_current) + " / " + fmtBytes(w.pod_resources.mem_max) : fmtBytes(w.pod_resources.mem_current) })
					}) : null,
					w.pod_resources.cpu_pct != null ? /* @__PURE__ */ jsx("div", {
						style: {
							...mono,
							color: "var(--text)"
						},
						children: i18nT("pages.devFleetPage.pod_cpu", { value: fmtPercent(w.pod_resources.cpu_pct / 100, { maximumFractionDigits: 1 }) })
					}) : null,
					w.pod_resources.tasks != null ? /* @__PURE__ */ jsx("div", {
						style: {
							...mono,
							color: "var(--text)"
						},
						children: i18nT("pages.devFleetPage.pod_tasks", { value: w.pod_resources.tasks })
					}) : null,
					w.pod_resources.home_bytes != null ? /* @__PURE__ */ jsx("div", {
						style: {
							...mono,
							color: "var(--text)"
						},
						children: i18nT("pages.devFleetPage.pod_home_size", { value: fmtBytes(w.pod_resources.home_bytes) })
					}) : null
				]
			}) : null,
			/* @__PURE__ */ jsxs("div", {
				style: {
					display: "flex",
					gap: 8,
					marginTop: 4
				},
				children: [d.pod_running ? /* @__PURE__ */ jsx(Btn, {
					onClick: () => {
						if (!logsOpen) {
							setLogsOpen(true);
							onLoadLogs();
						} else setLogsOpen(false);
					},
					disabled: !!logsLoading,
					children: iconLabel(/* @__PURE__ */ jsx(FileText, {
						size: 12,
						className: "lucide-inline"
					}), logsLoading ? i18nT("pages.devFleetPage.loading") : logsOpen ? i18nT("pages.devFleetPage.hide_logs") : i18nT("pages.devFleetPage.load_pod_logs"))
				}) : null, !w.is_main ? /* @__PURE__ */ jsx(Btn, {
					danger: true,
					onClick: onRemove,
					disabled: !!busy[w.name + ":remove"] || !!refreshing,
					children: iconLabel(/* @__PURE__ */ jsx(Trash2, {
						size: 13,
						className: "lucide-inline"
					}), i18nT("pages.devFleetPage.remove"))
				}) : null]
			}),
			logsOpen && logs ? /* @__PURE__ */ jsx("pre", {
				style: {
					margin: "4px 0 0",
					padding: "8px 10px",
					maxHeight: 200,
					overflow: "auto",
					fontSize: 11,
					lineHeight: 1.45,
					background: "var(--bg)",
					border: "1px solid var(--border)",
					borderRadius: 8,
					whiteSpace: "pre-wrap",
					wordBreak: "break-all"
				},
				children: logs
			}) : null
		]
	});
}
/** A worktree row's action buttons, its row menu and the rebase result chip. */
function DevFleetRowActions({ w, fleet, busy, rebaseResult, syncRun, gatewayMutating, liveStateUnknown, stagedWorktree, liveWorktree, dismissRebaseResult, act, launchQa, provision, syncMain, rebaseWorktree, restartGateway, makeLive, restorePending = false, podsAvailable, removeByName, onHost, hostNoPods }) {
	const restartsHere = !!fleet?.gateway_service_active && !restorePending;
	if (w.is_main) {
		const out = [/* @__PURE__ */ jsx(ConfirmBtn, {
			title: i18nT("pages.devFleetPage.pull_build_main"),
			desc: restartsHere ? i18nT("pages.devFleetPage.pulls_main_rebuilds_then_restarts_keep_page_open") : i18nT("pages.devFleetPage.pulls_main_and_rebuilds_6_min_does_not_restart"),
			confirmLabel: i18nT("pages.devFleetPage.start"),
			onConfirm: () => syncMain(),
			btn: { disabled: !!busy["__syncmain"] || syncRun?.status === "running" || gatewayMutating },
			children: iconLabel(/* @__PURE__ */ jsx(RefreshCw, {
				size: 13,
				className: "lucide-inline"
			}), busy["__syncmain"] || syncRun?.status === "running" ? i18nT("pages.devFleetPage.building") : i18nT("pages.devFleetPage.pull_build_2"))
		}, "sync")];
		const showRestart = restartsHere;
		const showCancel = !!w.is_live && !!stagedWorktree;
		if (showRestart && showCancel) out.push(/* @__PURE__ */ jsx(MenuBtn, { items: [{
			label: i18nT("pages.devFleetPage.restart"),
			icon: /* @__PURE__ */ jsx(RotateCw, {
				size: 13,
				className: "lucide-inline"
			}),
			onClick: () => restartGateway(),
			disabled: gatewayMutating
		}, {
			label: i18nT("pages.devFleetPage.cancel_staged_cutover"),
			icon: /* @__PURE__ */ jsx(X, {
				size: 13,
				className: "lucide-inline"
			}),
			onClick: () => makeLive(w),
			disabled: gatewayMutating,
			title: i18nT("pages.devFleetPage.keeps_this_checkout_the_live_target_and_discards", { staged: stagedWorktree?.name ?? "" })
		}] }, "gwmenu"));
		else {
			if (showRestart) out.push(/* @__PURE__ */ jsx(Btn, {
				onClick: () => restartGateway(),
				disabled: gatewayMutating,
				"aria-label": i18nT("pages.devFleetPage.restart_gateway"),
				children: iconLabel(/* @__PURE__ */ jsx(RotateCw, {
					size: 13,
					className: "lucide-inline"
				}), i18nT("pages.devFleetPage.restart"))
			}, "restart"));
			if (!w.is_live && !w.is_staged) out.push(/* @__PURE__ */ jsx(Btn, {
				onClick: () => makeLive(w),
				disabled: gatewayMutating || liveStateUnknown,
				title: liveStateUnknown ? i18nT("pages.devFleetPage.live_state_unknown") : i18nT("pages.devFleetPage.repoint_the_live_gateway_back_at_main_restarts_t"),
				"data-testid": liveStateUnknown ? "fleet-make-live-disabled-unknown" : void 0,
				children: iconLabel(/* @__PURE__ */ jsx(Rocket, {
					size: 13,
					className: "lucide-inline"
				}), i18nT("pages.devFleetPage.make_live"))
			}, "makelive"));
			if (showCancel) out.push(/* @__PURE__ */ jsx(Btn, {
				onClick: () => makeLive(w),
				disabled: gatewayMutating,
				title: i18nT("pages.devFleetPage.keeps_this_checkout_the_live_target_and_discards", { staged: stagedWorktree?.name ?? "" }),
				children: iconLabel(/* @__PURE__ */ jsx(X, {
					size: 13,
					className: "lucide-inline"
				}), i18nT("pages.devFleetPage.cancel_staged_cutover"))
			}, "cancelcutover"));
		}
		if (fleet?.build_pending) out.push(/* @__PURE__ */ jsx(Badge, {
			variant: "warn",
			title: i18nT("pages.devFleetPage.build_pending_restart_gateway_to_apply_kirocrew"),
			children: i18nT("pages.devFleetPage.build_pending")
		}, "bp"));
		return out;
	}
	const out = [];
	const stage = stageOf(w);
	const podBusy = !!(busy[w.name + ":up"] || busy[w.name + ":down"] || busy[w.name + ":restart"]);
	const spin = /* @__PURE__ */ jsx(LoaderCircle, {
		size: 13,
		className: "lucide-inline animate-spin",
		"aria-hidden": true
	});
	const startHere = !!onHost && podsAvailable && !w.running && stage !== "merged";
	if (startHere) out.push(/* @__PURE__ */ jsx(Btn, {
		onClick: () => act(w.name, "up"),
		disabled: podBusy || !!hostNoPods,
		title: hostNoPods || void 0,
		"aria-busy": podBusy,
		"data-testid": hostNoPods ? `fleet-start-no-pods-${w.name}` : void 0,
		children: iconLabel(podBusy ? spin : /* @__PURE__ */ jsx(Play, {
			size: 13,
			className: "lucide-inline",
			"aria-hidden": true
		}), i18nT("pages.devFleetPage.start_pod"))
	}, "up"));
	else if (onHost && stage === "not_built") {} else if (stage === "running") out.push(/* @__PURE__ */ jsx(Btn, {
		primary: true,
		onClick: () => act(w.name, "open"),
		disabled: podBusy,
		"aria-busy": podBusy,
		children: iconLabel(podBusy ? spin : /* @__PURE__ */ jsx(ExternalLink, {
			size: 13,
			className: "lucide-inline",
			"aria-hidden": true
		}), i18nT("pages.devFleetPage.open"))
	}, "open"));
	else if (stage === "ready" && podsAvailable) out.push(/* @__PURE__ */ jsx(Btn, {
		onClick: () => act(w.name, "up"),
		disabled: podBusy,
		"aria-busy": podBusy,
		children: iconLabel(podBusy ? spin : /* @__PURE__ */ jsx(Play, {
			size: 13,
			className: "lucide-inline",
			"aria-hidden": true
		}), i18nT("pages.devFleetPage.start_pod"))
	}, "up"));
	else if (stage === "not_built") out.push(/* @__PURE__ */ jsx(Btn, {
		onClick: () => provision(w.name),
		children: iconLabel(/* @__PURE__ */ jsx(Hammer, {
			size: 13,
			className: "lucide-inline",
			"aria-hidden": true
		}), i18nT("pages.devFleetPage.provision"))
	}, "prov"));
	else if (stage === "merged") out.push(/* @__PURE__ */ jsx(Btn, {
		danger: true,
		onClick: () => removeByName(w),
		disabled: !!busy[w.name + ":remove"],
		children: iconLabel(/* @__PURE__ */ jsx(Trash2, {
			size: 13,
			className: "lucide-inline",
			"aria-hidden": true
		}), i18nT("pages.devFleetPage.remove"))
	}, "remove"));
	if (podBusy && !startHere && stage !== "running" && stage !== "ready") out.push(/* @__PURE__ */ jsxs("span", {
		role: "status",
		style: {
			display: "inline-flex",
			alignItems: "center",
			gap: 4,
			fontSize: 11,
			color: "var(--muted)"
		},
		children: [spin, i18nT("pages.devFleetPage.starting")]
	}, "podbusy"));
	out.push(/* @__PURE__ */ jsx(MenuBtn, { items: [
		!onHost && podsAvailable && w.has_dist && !w.running && stage !== "ready" ? {
			label: i18nT("pages.devFleetPage.start_pod"),
			icon: /* @__PURE__ */ jsx(Play, {
				size: 13,
				className: "lucide-inline"
			}),
			onClick: () => act(w.name, "up")
		} : null,
		podsAvailable && w.running ? {
			label: i18nT("pages.devFleetPage.restart_pod"),
			icon: /* @__PURE__ */ jsx(RefreshCw, {
				size: 13,
				className: "lucide-inline"
			}),
			onClick: () => act(w.name, "restart")
		} : null,
		{
			label: i18nT("pages.devFleetPage.rebase_onto_main"),
			icon: /* @__PURE__ */ jsx(GitBranch, {
				size: 13,
				className: "lucide-inline"
			}),
			onClick: () => rebaseWorktree(w.name),
			disabled: !!busy[w.name + ":rebase"]
		},
		!w.is_live && !w.is_staged ? {
			label: i18nT("pages.devFleetPage.make_live"),
			icon: /* @__PURE__ */ jsx(Rocket, {
				size: 13,
				className: "lucide-inline"
			}),
			onClick: () => makeLive(w),
			disabled: gatewayMutating || liveStateUnknown,
			title: liveStateUnknown ? i18nT("pages.devFleetPage.live_state_unknown") : i18nT("pages.devFleetPage.repoint_the_live_gateway_at_this_worktree_restar")
		} : null,
		w.is_live && stagedWorktree ? {
			label: i18nT("pages.devFleetPage.cancel_staged_cutover"),
			icon: /* @__PURE__ */ jsx(X, {
				size: 13,
				className: "lucide-inline"
			}),
			onClick: () => makeLive(w),
			disabled: gatewayMutating,
			title: i18nT("pages.devFleetPage.keeps_this_checkout_the_live_target_and_discards", { staged: stagedWorktree.name })
		} : null,
		!w.is_live && stagedWorktree?.name === w.name && liveWorktree ? {
			label: i18nT("pages.devFleetPage.cancel_staged_cutover"),
			icon: /* @__PURE__ */ jsx(X, {
				size: 13,
				className: "lucide-inline"
			}),
			onClick: () => makeLive(liveWorktree),
			disabled: gatewayMutating,
			title: i18nT("pages.devFleetPage.keeps_the_live_checkout_the_live_target_and_disc", { staged: stagedWorktree.name })
		} : null,
		!onHost && podsAvailable ? {
			label: i18nT("pages.devFleetPage.qa_video"),
			icon: /* @__PURE__ */ jsx(Video, {
				size: 13,
				className: "lucide-inline"
			}),
			onClick: () => launchQa(w.name)
		} : null,
		podsAvailable && w.running ? {
			label: i18nT("pages.devFleetPage.stop_pod"),
			icon: /* @__PURE__ */ jsx(Square, {
				size: 13,
				className: "lucide-inline"
			}),
			onClick: () => act(w.name, "down"),
			danger: true
		} : null,
		stage !== "merged" ? {
			label: i18nT("pages.devFleetPage.remove"),
			icon: /* @__PURE__ */ jsx(Trash2, {
				size: 13,
				className: "lucide-inline"
			}),
			onClick: () => removeByName(w),
			disabled: !!busy[w.name + ":remove"],
			danger: true
		} : null
	] }, "menu"));
	const rr = rebaseResult[w.name];
	if (rr?.kind === "ok") out.push(/* @__PURE__ */ jsx(Clickable, {
		"aria-label": i18nT("pages.devFleetPage.dismiss"),
		onClick: () => dismissRebaseResult(w.name),
		style: {
			fontSize: 11,
			color: "var(--ok)",
			cursor: "pointer",
			maxWidth: 200,
			overflow: "hidden",
			textOverflow: "ellipsis",
			whiteSpace: "nowrap",
			background: "none",
			border: "none",
			padding: 0
		},
		children: rr.text
	}, "rr"));
	return out;
}
/** The main row's Pull+Build stepper: running, done or failed. */
function DevFleetSyncStepper({ syncRun, syncLogOpen, setSyncLogOpen, dismissSync }) {
	if (!syncRun) return null;
	const mono = {
		fontFamily: "ui-monospace, monospace",
		fontVariantNumeric: "tabular-nums",
		fontSize: 11,
		color: "var(--muted)"
	};
	if (syncRun.status === "running") return /* @__PURE__ */ jsxs("div", {
		style: {
			display: "flex",
			alignItems: "center",
			gap: 10,
			minWidth: 0
		},
		children: [
			/* @__PURE__ */ jsx(LoaderCircle, {
				role: "progressbar",
				"aria-label": i18nT("pages.devFleetPage.sync_progress"),
				className: "lucide-inline animate-spin",
				style: {
					color: "var(--accent)",
					flexShrink: 0
				}
			}),
			/* @__PURE__ */ jsx("span", {
				style: {
					fontSize: 11,
					fontWeight: 600,
					flexShrink: 0
				},
				children: i18nT("pages.devFleetPage.syncing")
			}),
			syncRun.stepLabel ? /* @__PURE__ */ jsx("span", {
				style: {
					...mono,
					flexShrink: 0
				},
				title: i18nT("pages.devFleetPage.current_step"),
				children: syncRun.stepLabel
			}) : null,
			/* @__PURE__ */ jsx("span", { style: {
				flex: 1,
				minWidth: 0
			} }),
			/* @__PURE__ */ jsx("span", {
				style: mono,
				children: fmtElapsed(Date.now() - syncRun.startedAt)
			}),
			/* @__PURE__ */ jsx(Clickable, {
				"aria-label": i18nT("pages.devFleetPage.toggle_log"),
				"aria-expanded": syncLogOpen,
				onClick: () => setSyncLogOpen((o) => !o),
				style: {
					background: "none",
					border: "none",
					color: "var(--muted)",
					cursor: "pointer",
					fontSize: 11,
					padding: 2
				},
				children: syncLogOpen ? i18nT("pages.devFleetPage.log") : i18nT("pages.devFleetPage.log_2")
			}),
			/* @__PURE__ */ jsx(Clickable, {
				"aria-label": i18nT("pages.devFleetPage.dismiss_sync_status"),
				onClick: () => dismissSync(syncRun?.rid),
				style: {
					background: "none",
					border: "none",
					color: "var(--muted)",
					cursor: "pointer",
					fontSize: 14,
					padding: 2
				},
				children: "×"
			})
		]
	});
	if (syncRun.status === "done") return /* @__PURE__ */ jsxs("div", {
		style: {
			display: "flex",
			alignItems: "center",
			gap: 8,
			minWidth: 0
		},
		children: [
			/* @__PURE__ */ jsxs("span", {
				style: {
					fontSize: 12,
					fontWeight: 600,
					color: "var(--ok)",
					display: "inline-flex",
					alignItems: "center",
					gap: 4
				},
				children: [
					/* @__PURE__ */ jsx(Check, {
						size: 12,
						className: "lucide-inline"
					}),
					" ",
					i18nT("pages.devFleetPage.synced")
				]
			}),
			/* @__PURE__ */ jsx("span", {
				style: {
					fontSize: 11,
					color: "var(--muted)"
				},
				children: i18nT("pages.devFleetPage.restart_gateway_to_apply_the_new_build")
			}),
			/* @__PURE__ */ jsx("span", { style: { flex: 1 } }),
			/* @__PURE__ */ jsx(Clickable, {
				"aria-label": i18nT("pages.devFleetPage.toggle_log"),
				"aria-expanded": syncLogOpen,
				onClick: () => setSyncLogOpen((o) => !o),
				style: {
					background: "none",
					border: "none",
					color: "var(--muted)",
					cursor: "pointer",
					fontSize: 11,
					padding: 2
				},
				children: syncLogOpen ? i18nT("pages.devFleetPage.log") : i18nT("pages.devFleetPage.log_2")
			}),
			/* @__PURE__ */ jsx(Clickable, {
				"aria-label": i18nT("pages.devFleetPage.dismiss_sync_status"),
				onClick: () => dismissSync(syncRun?.rid),
				style: {
					background: "none",
					border: "none",
					color: "var(--muted)",
					cursor: "pointer",
					fontSize: 14,
					padding: 2
				},
				children: "×"
			})
		]
	});
	return /* @__PURE__ */ jsxs("div", {
		style: {
			display: "flex",
			flexWrap: "wrap",
			alignItems: "center",
			justifyContent: "flex-end",
			gap: 8,
			minWidth: 0
		},
		children: [
			/* @__PURE__ */ jsx(ErrorNotice, {
				title: i18nT("pages.devFleetPage.pull_build_failed"),
				message: syncRun.last,
				messageClassName: "whitespace-pre-wrap",
				variant: "inline",
				askAgent: true,
				className: "basis-full min-w-0 flex-wrap select-text",
				testId: "sync-error"
			}),
			/* @__PURE__ */ jsx(Clickable, {
				"aria-label": i18nT("pages.devFleetPage.toggle_log"),
				"aria-expanded": syncLogOpen,
				onClick: () => setSyncLogOpen((o) => !o),
				style: {
					background: "none",
					border: "none",
					color: "var(--muted)",
					cursor: "pointer",
					fontSize: 11,
					padding: 2
				},
				children: syncLogOpen ? i18nT("pages.devFleetPage.log") : i18nT("pages.devFleetPage.log_2")
			}),
			/* @__PURE__ */ jsx(Clickable, {
				"aria-label": i18nT("pages.devFleetPage.dismiss_sync_status"),
				onClick: () => dismissSync(syncRun?.rid),
				style: {
					background: "none",
					border: "none",
					color: "var(--muted)",
					cursor: "pointer",
					fontSize: 14,
					padding: 2
				},
				children: "×"
			})
		]
	});
}
/** A worktree row's provision stepper: starting, running, done or failed. */
function DevFleetProvStepper({ w, prov, provLogOpen, dismissProv, toggleProvLog }) {
	const pr = prov[w.name];
	if (!pr) return null;
	const mono = {
		fontFamily: "ui-monospace, monospace",
		fontVariantNumeric: "tabular-nums",
		fontSize: 11,
		color: "var(--muted)"
	};
	const open = !!provLogOpen[w.name];
	const logToggle = /* @__PURE__ */ jsx(Clickable, {
		"aria-label": i18nT("pages.devFleetPage.toggle_provision_log"),
		"aria-expanded": open,
		onClick: () => toggleProvLog(w.name),
		style: {
			background: "none",
			border: "none",
			color: "var(--muted)",
			cursor: "pointer",
			fontSize: 11,
			padding: 2
		},
		children: open ? i18nT("pages.devFleetPage.log") : i18nT("pages.devFleetPage.log_2")
	});
	if (pr.failed) {
		const reason = pr.reason ?? splitReason(syncFailureTail(pr.lines));
		return /* @__PURE__ */ jsxs("div", {
			style: {
				display: "flex",
				flexWrap: "wrap",
				alignItems: "center",
				justifyContent: "flex-end",
				gap: 8,
				minWidth: 0
			},
			children: [
				/* @__PURE__ */ jsx(ErrorNotice, {
					title: pr.title ?? (pr.exit != null ? i18nT("pages.devFleetPage.provision_failed_exit_code", { code: pr.exit }) : i18nT("pages.devFleetPage.provision_failed")),
					message: reason.summary || i18nT("pages.devFleetPage.provision_failed"),
					messageClassName: "whitespace-pre-wrap",
					variant: "inline",
					askAgent: true,
					onDismiss: () => {
						dismissProv(w.name);
					},
					className: "basis-full min-w-0 flex-wrap",
					testId: `provision-error-${w.name}`
				}),
				reason.details ? /* @__PURE__ */ jsxs("details", {
					className: "dfl-details basis-full",
					"data-testid": `provision-error-details-${w.name}`,
					children: [/* @__PURE__ */ jsx("summary", { children: i18nT("pages.devFleetPage.reason_details") }), /* @__PURE__ */ jsx("pre", {
						className: "dfl-details-pre",
						children: reason.details
					})]
				}) : null,
				logToggle
			]
		});
	}
	if (pr.done) return /* @__PURE__ */ jsx("div", {
		style: {
			display: "flex",
			alignItems: "center",
			gap: 8,
			minWidth: 0
		},
		children: /* @__PURE__ */ jsxs("span", {
			style: {
				fontSize: 12,
				fontWeight: 600,
				color: "var(--ok)",
				display: "inline-flex",
				alignItems: "center",
				gap: 4
			},
			children: [
				/* @__PURE__ */ jsx(Check, {
					size: 12,
					className: "lucide-inline"
				}),
				" ",
				i18nT("pages.devFleetPage.provisioned")
			]
		})
	});
	const phase = provPhase(pr.lines);
	const last = lastLine(pr.lines);
	return /* @__PURE__ */ jsxs("div", {
		style: {
			display: "flex",
			alignItems: "center",
			gap: 10,
			minWidth: 0
		},
		children: [
			/* @__PURE__ */ jsx(LoaderCircle, {
				size: 12,
				className: "lucide-inline animate-spin",
				style: {
					color: "var(--accent)",
					flexShrink: 0
				}
			}),
			/* @__PURE__ */ jsx("span", {
				style: {
					fontSize: 11,
					fontWeight: 600,
					flexShrink: 0
				},
				title: last || void 0,
				"data-testid": `provision-state-${w.name}`,
				children: i18nT("pages.devFleetPage.provisioning")
			}),
			phase ? /* @__PURE__ */ jsx("span", {
				style: {
					fontSize: 10,
					fontWeight: 600,
					textTransform: "uppercase",
					letterSpacing: "0.05em",
					color: "var(--accent)",
					background: "var(--accent-subtle)",
					borderRadius: 5,
					padding: "1px 6px",
					flexShrink: 0
				},
				children: phase
			}) : null,
			/* @__PURE__ */ jsx("span", { style: { flex: 1 } }),
			/* @__PURE__ */ jsx("span", {
				style: mono,
				children: fmtElapsed(Date.now() - pr.startedAt)
			}),
			logToggle
		]
	});
}
// src/DevFleetPageNotices.tsx
var CODE_CLASS = "break-all rounded bg-bg px-1.5 py-0.5 text-text-strong select-text";
/** *text* with each `backticked` span set apart as code, so the command can be copied. */
function withCode(text) {
	return text.split("`").map((part, i) => i % 2 === 1 ? /* @__PURE__ */ jsx("code", {
		className: CODE_CLASS,
		children: part
	}, i) : /* @__PURE__ */ jsx("span", { children: part }, i));
}
/** The notices between the page header and the hosts and rows. */
function DevFleetPageNotices({ diskFailed, diskError, actionError, actionErrorRef, dismissActionError, gatewayError, setGatewayError, setDismissedUndoKey, gatewayMutating, makeLive, pinned, restoreInstalled, restorePending, restoreDismissed, setRestoreDismissed, restartCmd, restoreNotice, undoTarget, undoCurrent, undoKey, showUndoBanner, noFleet }) {
	const [pendingBefore, pendingAfter] = i18nT("pages.devFleetPage.restore_installed_restart_pending", { cmd: "\n" }).split("\n");
	return /* @__PURE__ */ jsxs(Fragment, { children: [
		pinned && !restorePending && /* @__PURE__ */ jsxs("div", {
			role: "note",
			"data-testid": "restore-installed-build",
			className: "flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 rounded-md border border-border bg-bg-elevated px-3 py-2.5 mt-3 text-[12.5px] leading-relaxed text-text-strong",
			children: [/* @__PURE__ */ jsxs("div", {
				className: "flex min-w-0 flex-1 items-center gap-2",
				children: [/* @__PURE__ */ jsx(Info, {
					className: "lucide-inline h-4 w-4 shrink-0 text-muted",
					"aria-hidden": true
				}), /* @__PURE__ */ jsx("span", {
					className: "min-w-0 break-words",
					children: i18nT("pages.devFleetPage.live_target_pinned_notice")
				})]
			}), /* @__PURE__ */ jsx("div", {
				className: "flex items-center gap-2 self-end sm:self-auto",
				children: /* @__PURE__ */ jsx(Btn, {
					onClick: () => {
						restoreInstalled();
					},
					disabled: gatewayMutating,
					children: iconLabel(/* @__PURE__ */ jsx(RotateCcw, {
						className: "lucide-inline h-3.5 w-3.5",
						"aria-hidden": true
					}), i18nT("pages.devFleetPage.restore_installed_build"))
				})
			})]
		}),
		restorePending && !restoreDismissed && /* @__PURE__ */ jsxs("div", {
			role: "status",
			"aria-live": "polite",
			"data-testid": "restore-installed-pending",
			className: "flex items-center gap-2 sm:gap-3 rounded-md border border-border bg-bg-elevated px-3 py-2.5 mt-3 text-[12.5px] leading-relaxed text-text-strong",
			children: [
				/* @__PURE__ */ jsx(Info, {
					className: "lucide-inline h-4 w-4 shrink-0 text-muted",
					"aria-hidden": true
				}),
				/* @__PURE__ */ jsx("span", {
					className: "min-w-0 flex-1 break-words",
					children: restoreNotice ? withCode(restoreNotice) : /* @__PURE__ */ jsxs(Fragment, { children: [
						pendingBefore,
						/* @__PURE__ */ jsx("code", {
							className: CODE_CLASS,
							children: restartCmd
						}),
						pendingAfter
					] })
				}),
				/* @__PURE__ */ jsx(Clickable, {
					"aria-label": i18nT("pages.devFleetPage.dismiss"),
					onClick: () => setRestoreDismissed(true),
					className: "inline-flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-bg-hover hover:text-text",
					children: /* @__PURE__ */ jsx(X, {
						className: "lucide-inline h-4 w-4",
						"aria-hidden": true
					})
				})
			]
		}),
		showUndoBanner && undoTarget && undoCurrent && /* @__PURE__ */ jsxs("div", {
			role: "status",
			"aria-live": "polite",
			"data-testid": "make-live-undo-banner",
			className: "flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 rounded-md border border-ok/40 bg-ok-subtle px-3 py-2.5 mt-3 text-[12.5px] leading-relaxed text-text-strong",
			children: [/* @__PURE__ */ jsxs("div", {
				className: "flex min-w-0 flex-1 items-center gap-2",
				children: [/* @__PURE__ */ jsx(Undo2, {
					className: "lucide-inline h-4 w-4 shrink-0 text-ok",
					"aria-hidden": true
				}), /* @__PURE__ */ jsx("span", {
					className: "min-w-0 break-words",
					children: i18nT("pages.devFleetPage.live_checkout_changed_to_name", { name: undoCurrent.name })
				})]
			}), /* @__PURE__ */ jsxs("div", {
				className: "flex items-center gap-2 self-end sm:self-auto",
				children: [/* @__PURE__ */ jsx(Btn, {
					onClick: () => makeLive(undoTarget, { undo: true }),
					disabled: gatewayMutating,
					className: "border-border-strong bg-bg-elevated",
					children: iconLabel(/* @__PURE__ */ jsx(Undo2, {
						className: "lucide-inline h-3.5 w-3.5",
						"aria-hidden": true
					}), i18nT("pages.devFleetPage.undo_to_name", { name: undoTarget.name }))
				}), /* @__PURE__ */ jsx(Clickable, {
					"aria-label": i18nT("pages.devFleetPage.dismiss"),
					onClick: () => {
						setDismissedUndoKey(undoKey);
						persistDismissedUndoKey(undoKey);
					},
					className: "inline-flex h-8 w-8 items-center justify-center rounded-md text-muted hover:bg-bg-hover hover:text-text",
					children: /* @__PURE__ */ jsx(X, {
						className: "lucide-inline h-4 w-4",
						"aria-hidden": true
					})
				})]
			})]
		}),
		/* @__PURE__ */ jsx(ErrorNotice, {
			message: gatewayError,
			askAgent: true,
			onDismiss: () => setGatewayError(null),
			className: "mt-3 select-text",
			testId: "gateway-restart-error"
		}),
		/* @__PURE__ */ jsx("div", {
			ref: actionErrorRef,
			children: /* @__PURE__ */ jsx(ErrorNotice, {
				message: actionError && actionError !== gatewayError ? actionError : null,
				askAgent: true,
				onDismiss: dismissActionError,
				className: "mt-3 select-text",
				testId: "devfleet-action-error"
			})
		}),
		!noFleet && diskFailed && /* @__PURE__ */ jsx(ErrorNotice, {
			title: i18nT("pages.devFleetPage.disk_usage_unavailable"),
			message: diskError instanceof Error ? diskError.message : String(diskError),
			variant: "inline",
			askAgent: true,
			className: "mt-3",
			testId: "disk-error"
		})
	] });
}
function standingNoteCount(n) {
	return [
		!!n.servingReason,
		n.podsUnavailable,
		!!n.gatewayReason,
		!!n.inferredRepo
	].filter(Boolean).length;
}
/** The panel that lists the standing notes. The serving-install warning comes
*  first: an older serving install also explains the other notes. */
function DevFleetStandingNotes({ notes, id }) {
	if (standingNoteCount(notes) === 0) return null;
	return /* @__PURE__ */ jsxs("div", {
		className: "dfl-notes",
		id,
		role: "region",
		"aria-label": i18nT("pages.devFleetPage.notes"),
		"data-testid": "fleet-notes",
		children: [
			notes.servingReason ? /* @__PURE__ */ jsxs("div", {
				className: "dfl-note-item",
				"data-tone": "warn",
				"data-testid": "serving-install-warning",
				children: [/* @__PURE__ */ jsx(AlertTriangle, {
					size: 14,
					className: "lucide-inline",
					"aria-hidden": true,
					style: { color: "var(--warn)" }
				}), /* @__PURE__ */ jsx("span", {
					className: "dfl-note-text",
					children: notes.servingReason
				})]
			}) : null,
			notes.podsUnavailable ? /* @__PURE__ */ jsxs("div", {
				className: "dfl-note-item",
				"data-testid": "pods-unavailable-note",
				children: [/* @__PURE__ */ jsx(Info, {
					size: 14,
					className: "lucide-inline",
					"aria-hidden": true
				}), /* @__PURE__ */ jsxs("span", {
					className: "dfl-note-text",
					children: [
						/* @__PURE__ */ jsx("span", {
							style: { color: "var(--text)" },
							children: i18nT("pages.devFleetPage.pods_are_unavailable_on_this_host")
						}),
						" ",
						notes.podsReason ? /* @__PURE__ */ jsx(Fragment, { children: notes.podsReason }) : null
					]
				})]
			}) : null,
			notes.gatewayReason ? /* @__PURE__ */ jsxs("div", {
				className: "dfl-note-item",
				"data-testid": "gateway-service-note",
				children: [/* @__PURE__ */ jsx(Info, {
					size: 14,
					className: "lucide-inline",
					"aria-hidden": true
				}), /* @__PURE__ */ jsx("span", {
					className: "dfl-note-text",
					children: notes.gatewayReason
				})]
			}) : null,
			notes.inferredRepo ? /* @__PURE__ */ jsxs("div", {
				className: "dfl-note-item",
				"data-testid": "inferred-main-checkout",
				children: [
					/* @__PURE__ */ jsx(Info, {
						size: 14,
						className: "lucide-inline",
						"aria-hidden": true
					}),
					/* @__PURE__ */ jsxs("span", {
						className: "dfl-note-text",
						children: [
							i18nT("pages.devFleetPage.the_primary_checkout_this_fleet_is_discovered_fr"),
							":",
							" ",
							/* @__PURE__ */ jsx("code", {
								className: "dfl-note-code",
								children: notes.inferredRepo
							}),
							" ",
							/* @__PURE__ */ jsx("span", {
								"data-testid": "inferred-main-checkout-not-fetched",
								children: i18nT("pages.devFleetPage.inferred_not_fetched")
							})
						]
					}),
					notes.onChooseRepo ? /* @__PURE__ */ jsx("button", {
						type: "button",
						className: "dfl-link",
						onClick: notes.onChooseRepo,
						"aria-haspopup": "dialog",
						"data-testid": "inferred-main-checkout-choose",
						children: i18nT("pages.devFleetPage.change")
					}) : null
				]
			}) : null
		]
	});
}
// src/devFleetCheckout.ts
/**
* The owner's choice of checkout, and of fetching the old file versions a partial clone
* lacks before a remote start, on the gateway's owner-only routes (`checkout`,
* `fetch-bases`; backend `gateway_checkout_routes`). Both are kept in this app's sealed
* record, which only the gateway writes; an agent tool writes it only after the owner's yes
* in the chat (`pod_fleet`).
*/
var str$3 = (v) => typeof v === "string" ? v : "";
async function fetchCheckoutChoices() {
	const b = await getGateway("/checkout");
	const rows = Array.isArray(b?.checkouts) ? b.checkouts : [];
	return {
		current: str$3(b?.current),
		source: str$3(b?.source),
		chosen: str$3(b?.chosen),
		envOverride: b?.env_override === true,
		ownSource: str$3(b?.own_source),
		checkouts: rows.flatMap((r) => {
			const o = r;
			return str$3(o?.path) ? [{
				path: str$3(o.path),
				kinds: Array.isArray(o.kinds) ? o.kinds.filter((k) => typeof k === "string") : []
			}] : [];
		})
	};
}
/** The body of a refusal the gateway answered, or the thrown error's text. */
function refusal$1(e) {
	if (e instanceof DevFleetApiError) try {
		const b = JSON.parse(e.body);
		return {
			ok: false,
			code: str$3(b?.code) || `http_${e.status}`,
			error: str$3(b?.error) || e.message
		};
	} catch {
		return {
			ok: false,
			code: `http_${e.status}`,
			error: e.message
		};
	}
	return {
		ok: false,
		code: "failed",
		error: e instanceof Error ? e.message : String(e)
	};
}
/** Store the owner's choice (`null` clears it); answers the checkout now in use, or why not. */
async function chooseCheckout(path) {
	try {
		return {
			ok: true,
			current: str$3((await postGateway("/checkout", { path }))?.current)
		};
	} catch (e) {
		return refusal$1(e);
	}
}
var parseFetch = (b) => {
	const o = b ?? {};
	return {
		checkout: str$3(o.checkout),
		on: o.on === true,
		supported: o.supported === true
	};
};
async function fetchFetchBases() {
	return parseFetch(await getGateway("/fetch-bases"));
}
async function setFetchBases(on) {
	return parseFetch(await postGateway("/fetch-bases", { on }));
}
/**
* The numbers of a "sent whole" note about missing old versions: how many, and about how
* many MiB (Kiro Crew's own words, `lacks <n> earlier file version(s)` and `about <x> MiB`).
*/
function wholeNoteNumbers(note) {
	const n = /lacks (\d+) earlier file version/.exec(note);
	const mib = /about ([\d.]+) MiB/.exec(note);
	return n && mib ? {
		n: Number(n[1]),
		mib: mib[1]
	} : null;
}
// src/DevFleetPageList.tsx
var STAGE_COLOR = {
	running: "var(--ok)",
	ready: "var(--info)",
	not_built: "var(--muted)",
	merged: "var(--aim)"
};
var STAGE_LABEL = {
	running: () => i18nT("pages.devFleetPage.stage_running"),
	ready: () => i18nT("pages.devFleetPage.stage_ready"),
	not_built: () => i18nT("pages.devFleetPage.stage_not_built"),
	merged: () => i18nT("pages.devFleetPage.stage_merged")
};
var PR_LABEL = {
	open: () => i18nT("pages.devFleetPage.pr_state_open"),
	draft: () => i18nT("pages.devFleetPage.pr_state_draft"),
	closed: () => i18nT("pages.devFleetPage.pr_state_closed"),
	merged: () => i18nT("pages.devFleetPage.pr_state_merged"),
	unknown: () => "…"
};
var PR_VARIANT = {
	open: "ok",
	draft: "warn",
	closed: "err",
	merged: "aim",
	unknown: "warn"
};
var Dot = ({ color }) => /* @__PURE__ */ jsx("span", {
	className: "dfl-dot",
	style: { background: color },
	"aria-hidden": true
});
/** Why a running pod booted signed out, by the CLI's code (the tool's `pod_sign_in.SIGN_IN_PROBLEMS`). */
var SIGN_IN_PROBLEM = {
	locked: () => i18nT("pages.devFleetPage.pod_problem_locked"),
	not_allowed: () => i18nT("pages.devFleetPage.pod_problem_not_allowed"),
	no_lend_grant: () => i18nT("pages.devFleetPage.pod_problem_no_lend_grant"),
	no_host_gateway: () => i18nT("pages.devFleetPage.pod_problem_no_host_gateway"),
	host_not_signed_in: () => i18nT("pages.devFleetPage.pod_problem_host_not_signed_in")
};
function stageHint(w, stage, podsAvailable) {
	if (stage === "running") return podHealthy(w) ? i18nT("pages.devFleetPage.qa_pod_is_running_click_open_to_use_it") : i18nT("pages.devFleetPage.qa_pod_is_running_but_failing_its_health_check");
	if (stage === "ready" && w.pod_process === "died") return i18nT("pages.devFleetPage.pod_process_died_hint");
	if (stage === "ready") return podsAvailable ? i18nT("pages.devFleetPage.stage_ready_hint") : i18nT("pages.devFleetPage.built_but_pods_cannot_run_on_this_host_preview_i");
	if (stage === "not_built") return i18nT("pages.devFleetPage.no_venv_ui_build_yet_provision_builds_this_workt");
	return i18nT("pages.devFleetPage.pr_merged");
}
/** How a running pod signed in, as a chip: the same on this computer and on a host. */
/** A pod on another host, as a row here says it: its last status read's word. */
var ELSEWHERE_PHASE = {
	running: () => i18nT("pages.devFleetPage.stage_running"),
	starting: () => i18nT("pages.devFleetPage.host_starting"),
	failed: () => i18nT("pages.devFleetPage.failed"),
	stopped: () => i18nT("pages.devFleetPage.host_stopped"),
	reading: () => i18nT("pages.devFleetPage.pod_reading"),
	unknown: () => i18nT("pages.devFleetPage.pod_state_unknown")
};
var SIGN_IN_CHIP = {
	host: () => i18nT("pages.devFleetPage.pod_sign_in_host"),
	api_key: () => i18nT("pages.devFleetPage.pod_sign_in_api_key"),
	host_login: () => i18nT("pages.devFleetPage.pod_sign_in_host_login"),
	none: () => i18nT("pages.devFleetPage.pod_sign_in_none")
};
/**
* What a remote start sent, in the row's Details: nothing (the host already has the
* commit, or public main has it), or the pack, its size and the seconds per step. A pack
* sent whole because objects were missing here is one sentence, its note in Details.
*/
/**
* What a row names below its own: its branch, or on no branch (git's `HEAD`) the short
* commit it is on; `''` when that is the row's name.
*/
function branchText(w) {
	if (w.branch && w.branch !== "HEAD") return w.branch === w.name ? "" : w.branch;
	return (w.remote_commit || w.head || "").slice(0, 7);
}
/** The one fact a remote pod row shows at rest beside its state: what its last start sent. */
function remoteFact(s) {
	if (!s) return "";
	if (s.outcome === "already_running") return i18nT("pages.devFleetPage.already_running");
	if (s.outcome === "rebuilding") return i18nT("pages.devFleetPage.rebuilding");
	return s.mode === "present" || s.mode === "github" ? i18nT("pages.devFleetPage.nothing_sent") : i18nT("pages.devFleetPage.sent_size", { size: fmtBytes(s.bytes) });
}
/**
* Everything a remote pod row knows beyond its state, in ONE closed Details: the phase,
* the commit it shipped and what stayed behind, what the last start sent (pack, size,
* seconds per step), why a pack went whole with its command, the Fetch first switch beside
* that note, the open link, and a failure's own lines.
*/
function RemotePodDetails({ w, c, failure }) {
	const s = w.remote_send;
	const fb = c.fetchBases;
	const onFetch = c.setFetchBasesOn;
	const numbers = s?.note ? wholeNoteNumbers(s.note) : null;
	const offer = !!numbers && !!fb?.supported && !fb.on && !!onFetch;
	const secs = s ? fmtNumber$1(Math.round(s.seconds * 10) / 10) : "";
	const line = !s ? "" : s.mode === "present" ? i18nT("pages.devFleetPage.remote_sent_nothing") : s.mode === "github" ? i18nT("pages.devFleetPage.remote_sent_public") : [s.pack === "thin" ? i18nT("pages.devFleetPage.remote_sent_thin") : s.pack === "whole" ? i18nT("pages.devFleetPage.remote_sent_whole") : "", i18nT("pages.devFleetPage.remote_sent", {
		size: fmtBytes(s.bytes),
		s: secs
	})].filter(Boolean).join(" · ");
	const steps = s ? Object.entries(s.timings).map(([k, v]) => `${k} ${fmtNumber$1(v)} s`).join(" · ") : "";
	return /* @__PURE__ */ jsxs("details", {
		className: "dfl-details dfl-line2 dfl-rowdetails",
		"data-testid": `fleet-remote-details-${w.name}`,
		children: [
			/* @__PURE__ */ jsx("summary", { children: i18nT("pages.devFleetPage.reason_details") }),
			/* @__PURE__ */ jsxs("div", {
				className: "dfl-line2 dfl-wrap",
				"data-testid": `fleet-remote-shipped-${w.name}`,
				children: [
					s && !w.remote_send_fresh ? /* @__PURE__ */ jsx("span", {
						className: "dfl-mut",
						"data-testid": `fleet-remote-fact-details-${w.name}`,
						children: remoteFact(s)
					}) : null,
					w.remote_phase ? /* @__PURE__ */ jsx("span", {
						className: "dfl-mut",
						children: i18nT("pages.devFleetPage.remote_row_phase", { phase: w.remote_phase })
					}) : null,
					w.remote_commit ? /* @__PURE__ */ jsx("span", {
						className: "dfl-mut",
						style: { fontFamily: "ui-monospace, monospace" },
						children: i18nT("pages.devFleetPage.remote_row_commit", { commit: w.remote_commit.slice(0, 7) })
					}) : null,
					w.remote_dirty === true ? /* @__PURE__ */ jsx("span", {
						className: "dfl-mut",
						style: { color: "var(--warn)" },
						children: i18nT("pages.devFleetPage.remote_row_dirty")
					}) : null,
					w.remote_dirty === false ? /* @__PURE__ */ jsx("span", {
						className: "dfl-mut",
						children: i18nT("pages.devFleetPage.remote_row_clean")
					}) : null
				]
			}),
			s ? /* @__PURE__ */ jsxs("div", {
				className: "dfl-line2 dfl-wrap",
				"data-testid": `fleet-remote-send-${w.name}`,
				children: [/* @__PURE__ */ jsx("span", {
					className: "dfl-mut",
					"data-testid": `fleet-remote-send-line-${w.name}`,
					children: line
				}), steps ? /* @__PURE__ */ jsx("span", {
					className: "dfl-mut",
					"data-testid": `fleet-remote-send-steps-${w.name}`,
					children: steps
				}) : null]
			}) : null,
			s?.note ? /* @__PURE__ */ jsxs("div", {
				className: "dfl-line2 dfl-wrap",
				children: [/* @__PURE__ */ jsx("span", {
					className: "dfl-mut",
					role: "note",
					"data-testid": `fleet-remote-pack-note-${w.name}`,
					children: /* @__PURE__ */ jsx(ReasonText, { text: `${i18nT("pages.devFleetPage.remote_pack_whole")}\n${s.note}` })
				}), offer && numbers ? /* @__PURE__ */ jsxs("span", {
					"data-testid": `fleet-fetch-bases-offer-${w.name}`,
					children: [
						/* @__PURE__ */ jsx(Btn, {
							onClick: () => onFetch?.(true),
							children: i18nT("pages.devFleetPage.fetch_bases_offer")
						}),
						" ",
						/* @__PURE__ */ jsx("span", {
							className: "dfl-mut",
							children: i18nT("pages.devFleetPage.fetch_bases_what", {
								n: fmtNumber$1(numbers.n),
								mib: numbers.mib
							})
						})
					]
				}) : null]
			}) : null,
			s?.note && fb?.on && onFetch ? /* @__PURE__ */ jsxs("div", {
				className: "dfl-line2",
				"data-testid": `fleet-fetch-bases-on-${w.name}`,
				children: [/* @__PURE__ */ jsx("span", {
					className: "dfl-mut",
					children: i18nT("pages.devFleetPage.fetch_bases_on")
				}), /* @__PURE__ */ jsx("button", {
					type: "button",
					className: "dfl-link",
					onClick: () => onFetch(false),
					children: i18nT("pages.devFleetPage.turn_off")
				})]
			}) : null,
			w.remote_link_expires && c.closeRemoteLink ? /* @__PURE__ */ jsxs("div", {
				className: "dfl-line2",
				"data-testid": `fleet-remote-link-${w.name}`,
				children: [/* @__PURE__ */ jsx("span", {
					className: "dfl-mut",
					children: i18nT("pages.devFleetPage.remote_link_open", { when: fmtRelative(w.remote_link_expires) })
				}), /* @__PURE__ */ jsx("button", {
					type: "button",
					className: "dfl-link",
					onClick: () => c.closeRemoteLink?.(w.name),
					children: i18nT("pages.devFleetPage.close_link")
				})]
			}) : null,
			failure ? /* @__PURE__ */ jsx("pre", {
				className: "dfl-details-pre",
				"data-testid": `provision-error-details-${w.name}`,
				children: failure
			}) : null
		]
	});
}
/** A remote pod's one state at the right of its row, with its timer and its one fact. */
function RemoteState({ w, pr, c }) {
	const fact = w.remote_send_fresh && !pr.failed ? remoteFact(w.remote_send) : "";
	return /* @__PURE__ */ jsxs("div", {
		className: "dfl-wide dfl-remote-state",
		children: [
			pr.failed ? /* @__PURE__ */ jsx("span", {
				className: "dfl-tag",
				"data-tone": pr.stuck ? "warn" : "danger",
				"data-testid": `fleet-remote-state-${w.name}`,
				children: pr.stuck ? pr.title : i18nT("pages.devFleetPage.failed")
			}) : /* @__PURE__ */ jsxs("span", {
				className: "dfl-stage",
				"data-testid": `fleet-remote-state-${w.name}`,
				children: [
					/* @__PURE__ */ jsx(LoaderCircle, {
						size: 12,
						className: "lucide-inline animate-spin",
						style: { color: "var(--accent)" },
						"aria-hidden": true
					}),
					i18nT("pages.devFleetPage.provisioning"),
					/* @__PURE__ */ jsx("span", {
						className: "dfl-mut",
						style: { fontVariantNumeric: "tabular-nums" },
						children: fmtElapsed(Date.now() - pr.startedAt)
					})
				]
			}),
			fact ? /* @__PURE__ */ jsx("span", {
				className: "dfl-tag",
				"data-testid": `fleet-remote-fact-${w.name}`,
				children: fact
			}) : null,
			pr.failed && pr.gone ? /* @__PURE__ */ jsx(Btn, {
				onClick: () => {
					c.act(w.name, "up");
				},
				disabled: !!c.hostNoPods,
				title: c.hostNoPods || void 0,
				children: i18nT("pages.devFleetPage.start_pod")
			}) : null,
			pr.failed ? /* @__PURE__ */ jsx(Btn, {
				onClick: () => {
					c.dismissProv(w.name);
				},
				children: i18nT("pages.devFleetPage.dismiss")
			}) : null
		]
	});
}
function StageLabel({ w, podsAvailable, unknown, onHost }) {
	const local = stageOf(w);
	const stage = onHost && local === "not_built" ? "ready" : local;
	if (w.remote_reading === "host_removing") return /* @__PURE__ */ jsxs("span", {
		className: "dfl-stage",
		"data-testid": `fleet-remote-host-removing-${w.name}`,
		children: [/* @__PURE__ */ jsx(Dot, { color: "var(--muted)" }), i18nT("pages.devFleetPage.pod_host_removing")]
	});
	if (w.remote_reading) {
		const word = i18nT(w.remote_reading === "unread" ? "pages.devFleetPage.pod_state_unknown" : "pages.devFleetPage.pod_reading");
		const upTo = w.remote_reading === "pending" && w.remote_read_keep ? `\u2264 ${i18nT("pages.devFleetPage.host_elapsed_min", { n: fmtNumber$1(Math.max(1, Math.ceil(w.remote_read_keep / 60))) })}` : "";
		return /* @__PURE__ */ jsxs("span", {
			className: "dfl-stage",
			title: i18nT(w.remote_reading === "unread" ? "pages.devFleetPage.pod_state_unknown_hint" : "pages.devFleetPage.pod_reading"),
			"data-testid": `fleet-remote-reading-${w.name}`,
			children: [
				/* @__PURE__ */ jsx(Dot, { color: "var(--muted)" }),
				word,
				upTo ? /* @__PURE__ */ jsx("span", {
					className: "dfl-mut",
					"data-testid": `fleet-remote-reading-up-to-${w.name}`,
					children: upTo
				}) : null
			]
		});
	}
	if (unknown && stage === "ready") return /* @__PURE__ */ jsxs("span", {
		className: "dfl-stage",
		title: i18nT("pages.devFleetPage.pod_state_unknown_hint"),
		"data-testid": `fleet-state-unknown-${w.name}`,
		children: [/* @__PURE__ */ jsx(Dot, { color: "var(--muted)" }), i18nT("pages.devFleetPage.pod_state_unknown")]
	});
	const sick = stage === "running" && !podHealthy(w);
	const died = stage === "ready" && w.pod_process === "died";
	return /* @__PURE__ */ jsxs("span", {
		className: "dfl-stage",
		title: onHost && local === "not_built" ? i18nT("pages.devFleetPage.source_remote_builds", { host: onHost }) : stageHint(w, stage, podsAvailable),
		"data-testid": died ? `fleet-pod-died-${w.name}` : void 0,
		children: [/* @__PURE__ */ jsx(Dot, { color: sick || died ? "var(--danger)" : STAGE_COLOR[stage] }), sick ? i18nT("pages.devFleetPage.stage_unhealthy") : died ? i18nT("pages.devFleetPage.pod_process_died") : STAGE_LABEL[stage]()]
	});
}
function PrPill({ w }) {
	const view = prView(w);
	if (!view) return /* @__PURE__ */ jsx("span", {
		className: "dfl-mut",
		style: { opacity: .5 },
		children: "—"
	});
	const word = PR_LABEL[view]();
	const text = w.pr?.number ? i18nT("pages.devFleetPage.pr_number_state", {
		number: String(w.pr.number),
		state: word
	}) : word;
	const pill = /* @__PURE__ */ jsx(Badge, {
		variant: PR_VARIANT[view],
		style: {
			whiteSpace: "nowrap",
			maxWidth: "100%",
			overflow: "hidden",
			textOverflow: "ellipsis"
		},
		children: text
	});
	const title = w.pr?.title || text;
	return w.pr?.url ? /* @__PURE__ */ jsx("a", {
		className: "dfl-pr",
		href: w.pr.url,
		target: "_blank",
		rel: "noopener noreferrer",
		title,
		style: { textDecoration: "none" },
		children: pill
	}) : /* @__PURE__ */ jsx("span", {
		className: "dfl-pr",
		title,
		children: pill
	});
}
/** The live, live-unverified and restart-pending badges a row or the main strip wears. */
function LiveBadges({ w, c }) {
	const cmd = c.fleet?.manual_restart || "kirocrew restart";
	return /* @__PURE__ */ jsxs(Fragment, { children: [w.is_live ? c.fleet?.live_verified === false ? /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsx(Badge, {
		variant: "warn",
		className: "text-[10px] px-1.5 py-0",
		title: i18nT("pages.devFleetPage.marked_live_but_this_install_cant_confirm_it"),
		children: i18nT("pages.devFleetPage.live_unverified")
	}), /* @__PURE__ */ jsx("span", {
		className: "text-[10px] text-muted",
		"data-testid": "fleet-live-unverified-reason",
		style: {
			overflow: "hidden",
			textOverflow: "ellipsis",
			minWidth: 0,
			flex: "1 1 0%",
			whiteSpace: "nowrap"
		},
		children: i18nT("pages.devFleetPage.marked_live_but_this_install_cant_confirm_it")
	})] }) : /* @__PURE__ */ jsx(Badge, {
		variant: "aim",
		className: "text-[10px] px-1.5 py-0",
		title: i18nT("pages.devFleetPage.the_live_gateway_on_this_port_runs_from_this_che"),
		children: i18nT("pages.devFleetPage.live")
	}) : null, w.is_staged ? /* @__PURE__ */ jsx(Badge, {
		variant: "warn",
		className: "text-[10px] px-1.5 py-0",
		title: c.stagedWorktree?.name === w.name ? i18nT("pages.devFleetPage.cutover_staged_run_cmd_to_finish_or_cancel", { cmd }) : i18nT("pages.devFleetPage.cutover_staged_run_the_restart_command_to_finish", { cmd }),
		children: i18nT("pages.devFleetPage.restart_pending")
	}) : null] });
}
/** A failed or conflicting rebase, as its own block under the row. */
function RebaseFailure({ w, c }) {
	const rr = c.rebaseResult[w.name];
	if (!rr || rr.kind === "ok") return null;
	return /* @__PURE__ */ jsx("div", {
		style: { margin: "0 0 10px" },
		children: /* @__PURE__ */ jsx(ErrorNotice, {
			message: rr.text,
			askAgent: true,
			onDismiss: () => c.dismissRebaseResult(w.name),
			testId: `rebase-error-${w.name}`
		})
	});
}
var actionProps = (w, c) => ({
	w,
	fleet: c.fleet,
	busy: c.busy,
	rebaseResult: c.rebaseResult,
	syncRun: c.syncRun,
	gatewayMutating: c.gatewayMutating,
	liveStateUnknown: c.liveStateUnknown,
	stagedWorktree: c.stagedWorktree,
	liveWorktree: c.liveWorktree,
	dismissRebaseResult: c.dismissRebaseResult,
	act: c.act,
	launchQa: c.launchQa,
	provision: c.provision,
	syncMain: c.syncMain,
	rebaseWorktree: c.rebaseWorktree,
	restartGateway: c.restartGateway,
	makeLive: c.makeLive,
	restorePending: !!c.restorePending,
	podsAvailable: c.podsAvailable,
	removeByName: c.removeByName,
	onHost: c.onHost,
	hostNoPods: c.hostNoPods
});
function Row({ w, c }) {
	const open = !!c.expanded[w.name];
	const pr = c.prov[w.name];
	const behind = w.behind ?? 0;
	const detail = c.detail[w.name];
	const remoteFailure = w.remote_host && pr?.failed ? {
		sentence: pr.reason?.summary || pr.lines[0] || pr.title || "",
		details: pr.reason?.details ?? ""
	} : null;
	return /* @__PURE__ */ jsxs("li", {
		className: "dfl-item",
		"data-testid": `fleet-row-${w.name}`,
		"data-stage": stageOf(w),
		children: [/* @__PURE__ */ jsxs("div", {
			className: "dfl-row",
			children: [/* @__PURE__ */ jsxs("div", {
				className: "dfl-namecell",
				children: [
					/* @__PURE__ */ jsxs("div", {
						className: "dfl-line",
						children: [
							/* @__PURE__ */ jsxs(Clickable, {
								className: "dfl-expand",
								"aria-label": open ? i18nT("pages.devFleetPage.collapse") : i18nT("pages.devFleetPage.expand"),
								"aria-expanded": open,
								onClick: () => {
									c.toggleExpand(w.name);
								},
								children: [/* @__PURE__ */ jsx(ChevronRight, {
									size: 14,
									className: "lucide-inline",
									"aria-hidden": true,
									style: {
										color: "var(--muted)",
										flex: "none",
										transform: open ? "rotate(90deg)" : "none",
										transition: "transform .12s"
									}
								}), /* @__PURE__ */ jsx("span", {
									className: "dfl-name",
									children: w.name
								})]
							}),
							w.dirty ? /* @__PURE__ */ jsxs("span", {
								title: i18nT("pages.devFleetPage.uncommitted_changes"),
								style: { color: "var(--warn)" },
								children: ["•", /* @__PURE__ */ jsx("span", {
									className: "dfl-sr",
									children: i18nT("pages.devFleetPage.uncommitted_changes")
								})]
							}) : null,
							/* @__PURE__ */ jsx(LiveBadges, {
								w,
								c
							}),
							w.runs_elsewhere ? /* @__PURE__ */ jsx("span", {
								className: "dfl-tag",
								"data-testid": `fleet-runs-elsewhere-${w.name}`,
								"data-tone": w.runs_elsewhere.some((e) => e.phase === "failed") ? "warn" : void 0,
								children: w.runs_elsewhere.map((e) => i18nT("pages.devFleetPage.remote_phase", {
									host: e.host,
									phase: ELSEWHERE_PHASE[e.phase]()
								})).join(" · ")
							}) : null
						]
					}),
					branchText(w) || w.running ? /* @__PURE__ */ jsxs("div", {
						className: "dfl-line2",
						children: [
							branchText(w) ? /* @__PURE__ */ jsx("span", {
								className: "dfl-sub",
								"data-testid": `fleet-branch-${w.name}`,
								children: branchText(w)
							}) : null,
							w.running && w.port ? /* @__PURE__ */ jsxs("span", {
								className: "dfl-mut",
								style: { fontFamily: "ui-monospace, monospace" },
								children: [":", w.port]
							}) : null,
							w.running ? /* @__PURE__ */ jsx(PodReadout, { r: w.pod_resources }) : null,
							w.running && w.pod_sign_in && SIGN_IN_CHIP[w.pod_sign_in] && !(w.remote_host && w.remote_send_fresh) ? /* @__PURE__ */ jsx("span", {
								className: "dfl-tag",
								"data-tone": w.pod_sign_in === "none" ? "warn" : void 0,
								"data-testid": `fleet-sign-in-mode-${w.name}`,
								title: w.pod_sign_in_note || (c.podSignInMode && c.podSignInMode !== w.pod_sign_in && SIGN_IN_CHIP[c.podSignInMode] ? i18nT("pages.devFleetPage.pod_sign_in_differs_tip", { mode: SIGN_IN_CHIP[c.podSignInMode]() }) : void 0),
								children: SIGN_IN_CHIP[w.pod_sign_in]()
							}) : null
						]
					}) : null,
					remoteFailure ? /* @__PURE__ */ jsx("div", {
						className: "dfl-line2 dfl-warnline",
						role: "alert",
						"data-testid": `provision-error-${w.name}`,
						children: remoteFailure.sentence
					}) : null,
					w.remote_host ? /* @__PURE__ */ jsx(RemotePodDetails, {
						w,
						c,
						failure: remoteFailure?.details
					}) : null,
					w.running && w.pod_sign_in_problem && SIGN_IN_PROBLEM[w.pod_sign_in_problem] ? /* @__PURE__ */ jsx("div", {
						className: "dfl-line2 dfl-warnline",
						role: "note",
						"data-testid": `fleet-sign-in-problem-${w.name}`,
						children: SIGN_IN_PROBLEM[w.pod_sign_in_problem]()
					}) : null,
					w.summary ? /* @__PURE__ */ jsx("div", {
						className: "dfl-sub",
						title: w.summary,
						style: {
							paddingLeft: 20,
							fontFamily: "inherit"
						},
						children: w.summary
					}) : null
				]
			}), pr && w.remote_host ? /* @__PURE__ */ jsx(RemoteState, {
				w,
				pr,
				c
			}) : pr ? /* @__PURE__ */ jsx("div", {
				className: "dfl-wide",
				children: /* @__PURE__ */ jsx(DevFleetProvStepper, {
					w,
					prov: c.prov,
					provLogOpen: c.provLogOpen,
					dismissProv: c.dismissProv,
					toggleProvLog: c.toggleProvLog
				})
			}) : /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsxs("div", {
				className: "dfl-facts",
				children: [
					/* @__PURE__ */ jsx(StageLabel, {
						w,
						podsAvailable: c.podsAvailable,
						unknown: c.stateUnknown,
						onHost: c.onHost
					}),
					c.fleet?.prs === false ? null : /* @__PURE__ */ jsx(PrPill, { w }),
					w.remote_host ? /* @__PURE__ */ jsx("span", {
						className: "dfl-clip",
						children: w.remote_send_fresh && remoteFact(w.remote_send) ? /* @__PURE__ */ jsx("span", {
							className: "dfl-tag",
							"data-testid": `fleet-remote-fact-${w.name}`,
							children: remoteFact(w.remote_send)
						}) : null
					}) : /* @__PURE__ */ jsxs("span", {
						className: "dfl-mut dfl-clip",
						title: [behind > 0 ? i18nT("pages.devFleetPage.commits_behind_main_2", { count: behind }) : i18nT("pages.devFleetPage.up_to_date_with_main"), c.fleet?.main_repo_inferred ? i18nT("pages.devFleetPage.not_fetched") : ""].filter(Boolean).join(" · "),
						children: [behind > 0 ? /* @__PURE__ */ jsxs("span", {
							style: { marginRight: 8 },
							children: ["↓", fmtNumber$1(behind)]
						}) : null, c.relTime(w.last_updated_at)]
					})
				]
			}), /* @__PURE__ */ jsx("div", {
				className: "dfl-acts",
				children: /* @__PURE__ */ jsx(DevFleetRowActions, { ...actionProps(w, c) })
			})] })]
		}), /* @__PURE__ */ jsxs("div", {
			className: "dfl-extra",
			children: [
				/* @__PURE__ */ jsx(RebaseFailure, {
					w,
					c
				}),
				pr && c.provLogOpen[w.name] ? /* @__PURE__ */ jsx(ProvLogPre, {
					lines: pr.lines || [],
					streaming: pr.status === "running" || pr.status === "starting"
				}) : null,
				open && c.detailLoading[w.name] && !detail ? /* @__PURE__ */ jsx(ContentSkeleton, { rows: 3 }) : null,
				open && detail ? /* @__PURE__ */ jsx("div", {
					className: "dfl-detail",
					children: detail.error ? /* @__PURE__ */ jsx(ErrorNotice, {
						message: detail.error,
						askAgent: true,
						testId: `worktree-detail-error-${w.name}`
					}) : /* @__PURE__ */ jsx(DetailPanel, {
						w,
						d: w.remote_host ? {
							...detail,
							pod_running: w.running,
							pod_port: w.remote_port ?? null
						} : detail,
						busy: c.busy,
						refreshing: !!c.detailLoading[w.name],
						onRemove: () => c.removeWorktree(w.name, {
							...w,
							...detail
						}),
						onLoadLogs: () => c.loadPodLogs(w.name),
						logs: c.podLogs[w.name],
						logsLoading: c.podLogsLoading[w.name]
					})
				}) : null
			]
		})]
	});
}
/** The primary checkout: its badges, Pull+Build and the gateway's own actions. */
function DevFleetMainStrip({ w, c }) {
	if (!w) return null;
	const base = c.fleet?.base_branch;
	const parked = !!base && !!w.branch && w.branch !== base;
	return /* @__PURE__ */ jsxs("section", {
		className: "dfl-main",
		"aria-label": w.name,
		"data-testid": "fleet-main-strip",
		children: [
			/* @__PURE__ */ jsxs("div", {
				className: "dfl-main-id",
				children: [
					/* @__PURE__ */ jsx("span", {
						className: "dfl-name",
						children: w.name
					}),
					parked ? /* @__PURE__ */ jsx(Badge, {
						variant: "warn",
						className: "text-[10px] px-1.5 py-0",
						title: i18nT("pages.devFleetPage.the_primary_checkout_is_on_branch_not_base", {
							branch: w.branch ?? "",
							base: base ?? ""
						}),
						children: i18nT("pages.devFleetPage.parked_on_branch", { branch: w.branch ?? "" })
					}) : /* @__PURE__ */ jsx("span", {
						className: "dfl-mut",
						title: i18nT("pages.devFleetPage.the_primary_checkout_this_fleet_is_discovered_fr"),
						children: i18nT("pages.devFleetPage.main")
					}),
					/* @__PURE__ */ jsx(LiveBadges, {
						w,
						c
					}),
					(w.behind ?? 0) > 0 ? /* @__PURE__ */ jsxs("span", {
						className: "dfl-mut",
						title: i18nT("pages.devFleetPage.commits_behind_main_2", { count: w.behind ?? 0 }),
						children: ["↓", fmtNumber$1(w.behind ?? 0)]
					}) : null,
					(w.behind ?? 0) > 0 && c.fleet?.main_repo_inferred ? /* @__PURE__ */ jsx("span", {
						className: "dfl-tag",
						"data-testid": "fleet-main-not-fetched",
						children: i18nT("pages.devFleetPage.not_fetched")
					}) : null,
					/* @__PURE__ */ jsx("span", {
						className: "dfl-mut",
						children: c.relTime(w.last_updated_at)
					}),
					c.fleet?.main_repo ? /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsx("span", {
						className: "dfl-sub dfl-path",
						title: c.fleet.main_repo,
						"data-testid": "fleet-main-path",
						children: c.fleet.main_repo
					}), c.changeCheckout ? /* @__PURE__ */ jsx("button", {
						type: "button",
						className: "dfl-link",
						onClick: c.changeCheckout,
						"aria-haspopup": "dialog",
						"data-testid": "fleet-checkout-change",
						children: i18nT("pages.devFleetPage.change")
					}) : null] }) : null
				]
			}),
			c.syncRun ? /* @__PURE__ */ jsx("div", {
				className: "dfl-main-wide",
				children: /* @__PURE__ */ jsx(DevFleetSyncStepper, {
					syncRun: c.syncRun,
					syncLogOpen: c.syncLogOpen,
					setSyncLogOpen: c.setSyncLogOpen,
					dismissSync: c.dismissSync
				})
			}) : /* @__PURE__ */ jsx("div", {
				className: "dfl-main-acts",
				children: /* @__PURE__ */ jsx(DevFleetRowActions, { ...actionProps(w, c) })
			}),
			c.syncRun && c.syncLogOpen ? /* @__PURE__ */ jsx("pre", {
				className: "dfl-log dfl-main-wide",
				style: { margin: 0 },
				children: filterStepMarkers(c.syncRun.lines || []).join("\n") || i18nT("pages.devFleetPage.no_output_yet")
			}) : null
		]
	});
}
function Section({ id, icon, title, rows, empty, c, after, action, unknown }) {
	return /* @__PURE__ */ jsxs("section", {
		"aria-labelledby": id,
		children: [
			/* @__PURE__ */ jsxs("div", {
				className: "dfl-sec-row",
				children: [/* @__PURE__ */ jsxs("h2", {
					className: "dfl-sec",
					id,
					children: [
						icon,
						title,
						unknown ? null : /* @__PURE__ */ jsx("span", {
							className: "dfl-count",
							children: fmtNumber$1(rows.length)
						})
					]
				}), action]
			}),
			rows.length === 0 && unknown ? null : /* @__PURE__ */ jsx("div", {
				className: "dfl-panel",
				children: rows.length === 0 ? /* @__PURE__ */ jsx("div", {
					className: "dfl-empty",
					children: empty
				}) : /* @__PURE__ */ jsx("ul", {
					style: {
						listStyle: "none",
						margin: 0,
						padding: 0
					},
					children: rows.map((w) => /* @__PURE__ */ jsx(Row, {
						w,
						c
					}, w.name))
				})
			}),
			after
		]
	});
}
/** "Pods on <host>" above "Branches", each a list of rows. */
function DevFleetRowLists({ pods, branches, hostLabel, filtered, legacyCount, showLegacy, toggleLegacy, c, podsCtx, branchesCtx, note, podsNote, podsError, onNewPod }) {
	const noMatch = i18nT("pages.devFleetPage.no_branch_matches");
	const legacy = legacyCount > 0 ? /* @__PURE__ */ jsx("button", {
		type: "button",
		className: "dfl-legacy",
		onClick: toggleLegacy,
		"aria-pressed": showLegacy,
		title: i18nT("pages.devFleetPage.worktrees_created_under_a_previous_repository_na"),
		children: showLegacy ? i18nT("pages.devFleetPage.hide_legacy_worktrees", { n: legacyCount }) : i18nT("pages.devFleetPage.legacy_worktrees_hidden_show", { n: legacyCount })
	}) : null;
	return /* @__PURE__ */ jsxs(Fragment, { children: [
		note ? /* @__PURE__ */ jsx("p", {
			className: "dfl-note",
			role: "note",
			"data-testid": "fleet-host-not-ready",
			children: note
		}) : null,
		podsError ? /* @__PURE__ */ jsx("p", {
			className: "dfl-note",
			role: "alert",
			"data-testid": "fleet-pods-unreadable",
			children: /* @__PURE__ */ jsx(ReasonText, {
				text: podsError,
				testId: "fleet-pods-unreadable-reason",
				render: (reason) => i18nT("pages.devFleetPage.pods_unreadable", { reason })
			})
		}) : null,
		podsNote ? /* @__PURE__ */ jsxs("p", {
			className: "dfl-statusline",
			"data-testid": "fleet-pods-not-enforced",
			children: [/* @__PURE__ */ jsx("span", {
				className: "dfl-tag",
				"data-tone": "warn",
				children: podsNote
			}), /* @__PURE__ */ jsx("span", {
				className: "dfl-tip",
				children: /* @__PURE__ */ jsx(InfoTip, {
					label: podsNote,
					text: i18nT("pages.devFleetPage.pods_limits_tip")
				})
			})]
		}) : null,
		/* @__PURE__ */ jsx(Section, {
			id: "dfl-pods-title",
			c: podsCtx ?? c,
			rows: pods,
			icon: /* @__PURE__ */ jsx(Server, {
				size: 14,
				className: "lucide-inline",
				"aria-hidden": true
			}),
			title: hostLabel == null ? i18nT("pages.devFleetPage.pods_on_this_computer") : i18nT("pages.devFleetPage.pods_on_host", { host: hostLabel }),
			empty: filtered ? noMatch : i18nT("pages.devFleetPage.no_pod_running"),
			unknown: !!podsError
		}),
		/* @__PURE__ */ jsx(Section, {
			id: "dfl-branches-title",
			c: branchesCtx ?? c,
			rows: branches,
			icon: /* @__PURE__ */ jsx(GitBranch, {
				size: 14,
				className: "lucide-inline",
				"aria-hidden": true
			}),
			title: i18nT("pages.devFleetPage.branches"),
			action: onNewPod ? /* @__PURE__ */ jsx(Btn, {
				primary: true,
				onClick: onNewPod,
				"aria-haspopup": "dialog",
				"data-testid": "fleet-new-pod-source",
				children: iconLabel(/* @__PURE__ */ jsx(GitBranch, {
					size: 13,
					className: "lucide-inline",
					"aria-hidden": true
				}), i18nT("pages.devFleetPage.new_pod_from_source"))
			}) : null,
			empty: filtered ? noMatch : i18nT("pages.devFleetPage.nothing_under_the_worktrees_root_yet"),
			after: legacy
		})
	] });
}
/** Filter, sort, Prune merged and the More actions menu, then one summary line. */
function DevFleetToolbar({ q, setQ, sortBy, setSortBy, total, shown, pruneBusy, pruneShipped, loading, invalidateAll, onNewPod, stageCounts, diskGb, diskFailed, fleet, noteCount, notesOpen, notesId, toggleNotes }) {
	const totals = fleet?.fleet_totals;
	const podHome = totals?.pod_home_bytes;
	const orphans = totals?.orphan_pods;
	const showTotals = podHome != null || orphans != null && orphans > 0;
	return /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsxs("div", {
		className: "dfl-tools",
		children: [
			/* @__PURE__ */ jsx("div", {
				className: "dfl-search",
				children: /* @__PURE__ */ jsx(SearchInput, {
					placeholder: i18nT("pages.devFleetPage.filter_worktrees"),
					value: q,
					onChange: (e) => setQ(e.target.value),
					"aria-label": i18nT("pages.devFleetPage.filter_worktrees_2")
				})
			}),
			/* @__PURE__ */ jsx("span", {
				className: "dfl-mut",
				"aria-live": "polite",
				children: q.trim() ? i18nT("pages.devFleetPage.rows_filtered_count", {
					count: total,
					shown: fmtNumber$1(shown),
					n: fmtNumber$1(total)
				}) : i18nT("pages.devFleetPage.rows_count", {
					count: total,
					n: fmtNumber$1(total)
				})
			}),
			/* @__PURE__ */ jsx(SimpleSelect, {
				options: [
					"status",
					"recent",
					"name",
					"behind"
				],
				optionLabels: [
					i18nT("pages.devFleetPage.sort_status"),
					i18nT("pages.devFleetPage.sort_recent"),
					i18nT("pages.devFleetPage.sort_name"),
					i18nT("pages.devFleetPage.sort_behind")
				],
				value: sortBy,
				onChange: setSortBy,
				"aria-label": i18nT("pages.devFleetPage.sort_worktrees"),
				style: { flexShrink: 0 }
			}),
			/* @__PURE__ */ jsx(Btn, {
				danger: !pruneBusy,
				onClick: pruneShipped,
				disabled: pruneBusy,
				"aria-busy": pruneBusy,
				children: iconLabel(pruneBusy ? /* @__PURE__ */ jsx(LoaderCircle, {
					className: "lucide-inline animate-spin",
					"aria-hidden": true
				}) : /* @__PURE__ */ jsx(Trash2, {
					size: 13,
					className: "lucide-inline",
					"aria-hidden": true
				}), i18nT(pruneBusy ? "pages.devFleetPage.scanning_merged" : "pages.devFleetPage.prune_merged"))
			}),
			noteCount > 0 ? /* @__PURE__ */ jsxs("button", {
				type: "button",
				className: "dfl-chip",
				"data-tone": "warn",
				"data-testid": "fleet-notes-chip",
				"aria-expanded": notesOpen,
				"aria-controls": notesOpen ? notesId : void 0,
				onClick: toggleNotes,
				children: [/* @__PURE__ */ jsx(AlertTriangle, {
					size: 13,
					className: "lucide-inline",
					"aria-hidden": true,
					style: { color: "var(--warn)" }
				}), i18nT("pages.devFleetPage.notes_count", {
					count: noteCount,
					n: fmtNumber$1(noteCount)
				})]
			}) : null,
			/* @__PURE__ */ jsx(MenuBtn, {
				testId: "fleet-toolbar-more",
				busy: false,
				trigger: iconLabel(/* @__PURE__ */ jsx(Ellipsis, {
					size: 14,
					className: "lucide-inline",
					"aria-hidden": true
				}), i18nT("pages.devFleetPage.more_actions")),
				items: [{
					label: i18nT("pages.devFleetPage.refresh"),
					icon: /* @__PURE__ */ jsx(RefreshCw, {
						size: 13,
						className: "shrink-0 text-muted",
						"aria-hidden": "true"
					}),
					onClick: () => invalidateAll(),
					disabled: loading,
					hint: i18nT("pages.devFleetPage.refresh_fleet"),
					testId: "fleet-toolbar-refresh"
				}, {
					label: i18nT("pages.devFleetPage.create_release_worktree"),
					icon: /* @__PURE__ */ jsx(Tag, {
						size: 13,
						className: "shrink-0 text-muted",
						"aria-hidden": "true"
					}),
					onClick: () => onNewPod({
						source: "stable",
						stopAfter: "worktree"
					})
				}]
			})
		]
	}), /* @__PURE__ */ jsxs("div", {
		className: "dfl-sum",
		"data-testid": "fleet-summary",
		children: [
			STAGE_ORDER.map((s) => /* @__PURE__ */ jsxs("span", {
				className: "dfl-legend",
				"data-testid": `fleet-count-${s}`,
				children: [
					/* @__PURE__ */ jsx(Dot, { color: STAGE_COLOR[s] }),
					STAGE_LABEL[s](),
					" ",
					/* @__PURE__ */ jsx("b", { children: fmtNumber$1(stageCounts[s]) })
				]
			}, s)),
			/* @__PURE__ */ jsxs("span", {
				className: "dfl-legend",
				children: [
					i18nT("pages.devFleetPage.disk_worktrees"),
					" ",
					/* @__PURE__ */ jsx("b", { children: diskFailed ? "—" : diskGb })
				]
			}),
			showTotals ? /* @__PURE__ */ jsxs("span", {
				"data-testid": "fleet-totals",
				className: "dfl-legend",
				style: { gap: 14 },
				children: [podHome != null ? /* @__PURE__ */ jsx("span", {
					title: i18nT("pages.devFleetPage.total_disk_used_by_running_pod_homes"),
					children: i18nT("pages.devFleetPage.pod_home_disk", { value: fmtBytes(podHome) })
				}) : null, orphans != null && orphans > 0 ? /* @__PURE__ */ jsxs("span", {
					title: i18nT("pages.devFleetPage.pod_homes_left_on_disk_with_no_live_pod"),
					style: { color: "var(--warn)" },
					children: [
						/* @__PURE__ */ jsx(AlertTriangle, {
							size: 12,
							className: "lucide-inline",
							"aria-hidden": true
						}),
						" ",
						i18nT("pages.devFleetPage.orphan_pods_label", { value: orphans })
					]
				}) : null]
			}) : null
		]
	})] });
}
// src/devFleetAttach.ts
/**
* An existing machine the owner attaches over SSH: every name the page reads, in one place.
*
* Kiro Crew's `ssh_attach` lane. The owner types an SSH destination on the page; Kiro
* Crew runs one preflight over the owner's own ssh and the machine becomes a host this
* app lists. `backend/hosts_attach.py` holds the backend's copy of these names, a test
* holds the two equal, and a contract test holds them to Kiro Crew's code.
*
* Who: the owner, on Kiro Crew's own owner routes (from this page, or from a chat after
* the owner's yes there). Detach never deletes, stops or changes the machine; "Also
* delete the host pods folder" removes that one folder and nothing else.
*/
var ATTACH_ROUTE = "/api/hosts/attached";
var PREFLIGHT_ERRORS = [
	"host_key_unknown",
	"host_key_changed",
	"auth_failed",
	"cannot_reach",
	"proxy_tool_missing",
	"ssh_missing",
	"ssh_failed",
	"control_wedged",
	"platform_unsupported",
	"transport_timed_out",
	"no_answer",
	"host_not_ready",
	"no_tools",
	"no_python"
];
var DRIVERS = [
	"installed",
	"bootstrap",
	"none"
];
/**
* The two risk sentences by Kiro Crew's ids, and this app's own translation of each: the
* page cannot read Kiro Crew's catalogue, so it carries Kiro Crew's sentences under the same
* ids (a test holds the English to Kiro Crew's). The key acknowledgment counts by the id alone.
*/
var NOTICE_KEYS = {
	attach_notice: "pages.coreNotices.attach_notice",
	attach_key_notice: "pages.coreNotices.attach_key_notice"
};
/** The sentence the owner reads: this app's translation under its id, else Kiro Crew's English as it came. */
function noticeText(id, user, english) {
	const key = NOTICE_KEYS[id];
	return key ? i18nT(key, { user: user || "the ssh user" }) : english;
}
function noticeOf(b) {
	if (!b || !str$2(b.notice) && !str$2(b.notice_id)) return void 0;
	const params = isObj$2(b.notice_params) ? b.notice_params : {};
	return {
		text: str$2(b.notice),
		id: str$2(b.notice_id),
		user: str$2(params.user) || str$2(b.remote_user)
	};
}
/** The tools a preflight says it found, and where: `non_login`, `login` or `''` (not found). */
var TOOL_NAMES = [
	"git",
	"node",
	"npm",
	"kirocrew",
	"python"
];
var attachCheckPath = (jobId) => `${ATTACH_ROUTE}/${encodeURIComponent(jobId)}/check`;
var attachDetachPath = (jobId) => `${ATTACH_ROUTE}/${encodeURIComponent(jobId)}/detach`;
var isObj$2 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var str$2 = (v) => typeof v === "string" ? v : "";
function parsePreflight(v) {
	if (!isObj$2(v) || !Object.keys(v).length) return null;
	const code = str$2(v.code);
	const driver = str$2(v.driver);
	return {
		ok: v.ok === true,
		platform: str$2(v.platform),
		arch: str$2(v.arch),
		missing: Array.isArray(v.missing) ? v.missing.filter((m) => typeof m === "string" && !!m) : [],
		driver: DRIVERS.includes(driver) ? driver : "",
		driverReason: str$2(v.driver_reason),
		code: PREFLIGHT_ERRORS.includes(code) ? code : code ? "host_failed" : "",
		checkedAt: typeof v.checked_at === "number" ? v.checked_at * 1e3 : 0,
		reached: typeof v.reached === "boolean" ? v.reached : null,
		toolPaths: isObj$2(v.tool_paths) ? Object.fromEntries(TOOL_NAMES.map((t) => [t, ["non_login", "login"].includes(str$2(v.tool_paths[t])) ? str$2(v.tool_paths[t]) : ""])) : null
	};
}
/** A preflight's Details lines that say how it ran: reached, and where each tool was found. */
function preflightFacts(p) {
	return [p.reached == null ? "" : `reached: ${p.reached ? "yes" : "no"}`, p.toolPaths ? `tool_paths: ${TOOL_NAMES.map((t) => `${t}=${p.toolPaths?.[t] || "-"}`).join(" ")}` : ""].filter(Boolean);
}
/** The one command the owner runs in their own terminal to accept an unknown host key. */
function hostKeyCommand(destination, port) {
	return `ssh ${port ? `-p ${port} ` : ""}${destination} true`;
}
function refusal(e) {
	if (e instanceof DevFleetApiError) try {
		const b = JSON.parse(e.body);
		return {
			ok: false,
			code: str$2(b?.code) || `http_${e.status}`,
			error: str$2(b?.error) || e.message,
			remoteUser: str$2(b?.remote_user),
			notice: isObj$2(b) ? noticeOf(b) : void 0
		};
	} catch {
		return {
			ok: false,
			code: `http_${e.status}`,
			error: e.message
		};
	}
	return {
		ok: false,
		code: e?.name === "AppApiPermissionError" ? "not_approved" : "failed",
		error: e instanceof Error ? e.message : String(e)
	};
}
function answer(b) {
	const host = isObj$2(b) && isObj$2(b.host) ? b.host : {};
	const jobId = isObj$2(b) ? str$2(b.job_id) || str$2(host.job_id) : "";
	if (!isObj$2(b) || !jobId) return {
		ok: false,
		code: "unreadable",
		error: ""
	};
	const facts = isObj$2(host.attach) ? host.attach : {};
	return {
		ok: true,
		jobId,
		preflight: parsePreflight(b.preflight),
		remoteUser: str$2(b.remote_user) || str$2(facts.remote_user),
		keyAcknowledged: typeof b.key_acknowledged === "boolean" ? b.key_acknowledged : typeof facts.key_acknowledged === "boolean" ? facts.key_acknowledged : void 0,
		ownerMustRead: b["owner_must_read"] ? noticeOf(b) : void 0
	};
}
/**
* Attach *destination* for this app. Sent first without `acknowledged`, Kiro Crew answers
* `not_acknowledged` with the remote user its ssh configuration resolves (no connect); the
* dialog shows the risk line with that user, and only then sends `acknowledged: true`.
*/
async function attachHost(destination, port, label, acknowledged, notice) {
	try {
		const body = {
			app: appName(),
			destination,
			page_app: appName()
		};
		if (acknowledged) body.acknowledged = true;
		if (acknowledged && notice?.id) body.notice_id = notice.id;
		if (acknowledged && notice?.text) body.notice = notice.text;
		if (port) body.port = port;
		if (label) body.label = label;
		return answer(await callAttachRoute(ATTACH_ROUTE, "POST", body));
	} catch (e) {
		return refusal(e);
	}
}
/** Run the preflight of an attached host again (after the owner accepted its key). */
async function checkAttached(jobId, keyNotice) {
	const body = {
		app: appName(),
		page_app: appName()
	};
	if (keyNotice) {
		body.acknowledged = true;
		if (keyNotice.id) body.notice_id = keyNotice.id;
		if (keyNotice.text) body.notice = keyNotice.text;
	}
	try {
		return answer(await callAttachRoute(attachCheckPath(jobId), "POST", body));
	} catch (e) {
		return refusal(e);
	}
}
/** Kiro Crew's sentence (`{user}` in it) with the host's remote user, as Kiro Crew fills it. */
var riskSentence = (template, user) => template.replace("{user}", user || "the ssh user");
/** Detach a host: the machine and its files stay; `clean` also deletes the host pods folder. */
async function detachHost(jobId, clean) {
	try {
		const b = await callAttachRoute(attachDetachPath(jobId), "POST", {
			app: appName(),
			clean,
			page_app: appName()
		});
		if (!isObj$2(b) || b.detached !== true) return {
			ok: false,
			code: "unreadable",
			error: ""
		};
		return {
			ok: true,
			leftBehind: Array.isArray(b.left_behind) ? b.left_behind.filter((x) => typeof x === "string").join("\n") : str$2(b.left_behind)
		};
	} catch (e) {
		return refusal(e);
	}
}
/** What the destination field takes, as Kiro Crew checks it (`validate_ssh_host`). */
function destinationOk(v) {
	return v.length > 0 && v.length <= 255 && !v.startsWith("-") && (v.match(/@/g) ?? []).length <= 1 && v.split("@").every((s) => /^[A-Za-z0-9._-]+$/.test(s));
}
/** A preflight in a few chips, one sentence for what is missing and the rest in Details. */
function PreflightView({ p, destination, port, testId, keyNotChecked, inDetails }) {
	const [first, ...rest] = p.missing;
	const details = [
		...rest,
		p.driver ? `driver: ${p.driver}${p.driverReason ? ` (${p.driverReason})` : ""}` : "",
		p.code ? p.code : "",
		...preflightFacts(p),
		keyNotChecked ? i18nT("pages.devFleetPage.key_not_checked_details") : ""
	].filter(Boolean);
	return /* @__PURE__ */ jsxs("div", {
		className: "dfl-preflight",
		"data-testid": testId,
		children: [
			/* @__PURE__ */ jsxs("div", {
				className: "dfl-line2 dfl-wrap",
				style: { paddingLeft: 0 },
				children: [p.platform ? /* @__PURE__ */ jsx("span", {
					className: "dfl-tag",
					children: [p.platform, p.arch].filter(Boolean).join(" ")
				}) : null, /* @__PURE__ */ jsx("span", {
					className: "dfl-tag",
					"data-tone": p.ok ? "ok" : "warn",
					children: i18nT(p.ok ? "pages.devFleetPage.can_run_pods" : "pages.devFleetPage.cannot_run_pods")
				})]
			}),
			first ? /* @__PURE__ */ jsx("p", {
				className: "dfl-warnline",
				style: {
					paddingLeft: 0,
					margin: "6px 0 0"
				},
				role: "note",
				children: first
			}) : null,
			p.code === "host_key_unknown" ? /* @__PURE__ */ jsxs("div", {
				className: "dfl-line2 dfl-wrap",
				style: { paddingLeft: 0 },
				"data-testid": `${testId}-key`,
				children: [
					/* @__PURE__ */ jsx("span", {
						className: "dfl-mut",
						children: i18nT("pages.devFleetPage.run_in_terminal")
					}),
					/* @__PURE__ */ jsx("code", {
						className: "dfl-cmd",
						"data-testid": `${testId}-command`,
						children: hostKeyCommand(destination, port)
					}),
					/* @__PURE__ */ jsx("button", {
						type: "button",
						className: "dfl-link",
						onClick: () => {
							navigator.clipboard?.writeText(hostKeyCommand(destination, port));
						},
						children: i18nT("pages.devFleetPage.copy")
					})
				]
			}) : null,
			details.length && inDetails ? /* @__PURE__ */ jsx("pre", {
				className: "dfl-details-pre",
				children: details.join("\n")
			}) : null,
			details.length && !inDetails ? /* @__PURE__ */ jsxs("details", {
				className: "dfl-details",
				children: [/* @__PURE__ */ jsx("summary", { children: i18nT("pages.devFleetPage.reason_details") }), /* @__PURE__ */ jsx("pre", {
					className: "dfl-details-pre",
					children: details.join("\n")
				})]
			}) : null
		]
	});
}
/** A key acknowledgment someone other than the machine's owner answered: not an error, one line and the sentence. */
function OwnerMustRead({ n, testId }) {
	return /* @__PURE__ */ jsxs("p", {
		className: "dfl-note",
		role: "status",
		style: { paddingLeft: 0 },
		"data-testid": testId,
		children: [
			i18nT("pages.devFleetPage.owner_must_read"),
			" ",
			noticeText(n.id, n.user, n.text)
		]
	});
}
function AttachHostDialog({ open, onClose, kindSwitch, limitLine, atLimit, onAttached, notice = "", noticeId = "" }) {
	const [destination, setDestination] = useState("");
	const [port, setPort] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const [result, setResult] = useState(null);
	const [attachedRes, setAttachedRes] = useState(null);
	const [seen, setSeen] = useState(null);
	const asked = useRef("");
	const portN = port.trim() ? Number(port) : 0;
	const portOk = !port.trim() || Number.isInteger(portN) && portN > 0 && portN < 65536;
	const dest = destination.trim();
	const key = `${dest}:${portN}`;
	const valid = destinationOk(dest) && portOk;
	const shown = seen?.key === key ? seen : null;
	const attached = attachedRes?.ok ? attachedRes : null;
	const canSubmit = !attached && !atLimit && !submitting && valid && !!shown;
	useEffect(() => {
		if (!open) {
			setResult(null);
			setAttachedRes(null);
			setSubmitting(false);
			setSeen(null);
			asked.current = "";
		}
	}, [open]);
	async function lookUp() {
		if (!open || !valid || attached || atLimit || asked.current === key) return;
		const want = key;
		asked.current = want;
		setResult(null);
		const r = await attachHost(dest, portN, "", false);
		if (asked.current !== want) return;
		if (!r.ok && r.code === "not_acknowledged") setSeen({
			key: want,
			user: r.remoteUser ?? "",
			notice: r.notice
		});
		else {
			setResult(r);
			if (r.ok) {
				setAttachedRes(r);
				onAttached(r.jobId, r.preflight?.ok === true);
				if (r.preflight?.ok) onClose();
			}
		}
	}
	useEffect(() => {
		if (!open || !valid) return;
		const t = setTimeout(() => {
			lookUp();
		}, 700);
		return () => clearTimeout(t);
	}, [
		key,
		open,
		valid
	]);
	async function run(call) {
		setSubmitting(true);
		try {
			const r = await call();
			setResult(r);
			if (r.ok) {
				setAttachedRes(r);
				onAttached(r.jobId, r.preflight?.ok === true);
				if (r.preflight?.ok) onClose();
			}
		} finally {
			setSubmitting(false);
		}
	}
	/** The one acknowledged call: only for the destination and port whose line is on screen. */
	function attachShown() {
		if (!canSubmit || !shown) return;
		run(() => attachHost(dest, portN, "", true, shown.notice));
	}
	const waitTitle = valid && !shown && !attached ? i18nT("pages.devFleetPage.attach_user_tip") : void 0;
	return /* @__PURE__ */ jsxs(Modal, {
		open,
		onClose,
		title: i18nT("pages.devFleetPage.add_host"),
		maxWidth: 500,
		footer: /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsx(Btn, {
			onClick: onClose,
			children: attached ? i18nT("pages.devFleetPage.close") : i18nT("pages.devFleetPage.cancel")
		}), attached && !attached.preflight?.ok ? /* @__PURE__ */ jsx(Btn, {
			primary: true,
			onClick: () => {
				run(() => checkAttached(attached.jobId));
			},
			disabled: submitting,
			"aria-busy": submitting,
			children: i18nT("pages.devFleetPage.sign_in_recheck")
		}) : /* @__PURE__ */ jsx(Btn, {
			primary: true,
			onClick: attachShown,
			disabled: !canSubmit,
			title: waitTitle,
			"aria-busy": submitting,
			"data-testid": "fleet-attach-submit",
			children: i18nT("pages.devFleetPage.add_host")
		})] }),
		children: [limitLine ? /* @__PURE__ */ jsx("p", {
			className: "text-sm text-muted",
			style: { margin: "0 0 10px" },
			"data-testid": "fleet-host-limits",
			children: limitLine
		}) : null, /* @__PURE__ */ jsxs("form", {
			onSubmit: (e) => {
				e.preventDefault();
				if (shown) attachShown();
				else lookUp();
			},
			noValidate: true,
			children: [
				kindSwitch,
				/* @__PURE__ */ jsxs("fieldset", {
					className: "dfl-fs",
					disabled: submitting || !!attached,
					children: [/* @__PURE__ */ jsxs("label", {
						style: {
							display: "block",
							minWidth: 0
						},
						children: [/* @__PURE__ */ jsx("span", {
							className: "dfl-fld",
							children: i18nT("pages.devFleetPage.ssh_destination")
						}), /* @__PURE__ */ jsx("input", {
							className: "dfl-inp",
							value: destination,
							onChange: (e) => setDestination(e.target.value),
							onBlur: () => {
								lookUp();
							},
							placeholder: i18nT("pages.devFleetPage.ssh_destination_placeholder"),
							maxLength: 255,
							autoComplete: "off",
							spellCheck: false,
							required: true,
							"aria-invalid": !!dest && !destinationOk(dest),
							"data-testid": "fleet-attach-destination"
						})]
					}), /* @__PURE__ */ jsxs("details", {
						className: "dfl-options",
						"data-testid": "fleet-attach-options",
						children: [/* @__PURE__ */ jsxs("summary", { children: [/* @__PURE__ */ jsx("span", { children: i18nT("pages.devFleetPage.host_options") }), /* @__PURE__ */ jsx("span", {
							className: "dfl-options-sum",
							children: portN ? fmtNumber$1(portN, { useGrouping: false }) : ""
						})] }), /* @__PURE__ */ jsxs("label", {
							style: {
								display: "block",
								minWidth: 0,
								maxWidth: 160
							},
							children: [/* @__PURE__ */ jsx("span", {
								className: "dfl-fld",
								children: i18nT("pages.devFleetPage.ssh_port")
							}), /* @__PURE__ */ jsx("input", {
								className: "dfl-inp",
								type: "number",
								min: 1,
								max: 65535,
								step: 1,
								value: port,
								onChange: (e) => setPort(e.target.value),
								onBlur: () => {
									lookUp();
								},
								"aria-invalid": !portOk,
								"data-testid": "fleet-attach-port"
							})]
						})]
					})]
				}),
				/* @__PURE__ */ jsx("p", {
					className: "dfl-note",
					role: "note",
					"data-testid": "fleet-attach-risk",
					children: shown?.notice ? noticeText(shown.notice.id, shown.notice.user || shown.user, shown.notice.text) : notice || noticeId ? noticeText(noticeId, attached?.remoteUser || shown?.user || "", riskSentence(notice, attached?.remoteUser || shown?.user || "")) : ""
				}),
				attached?.ownerMustRead ? /* @__PURE__ */ jsx(OwnerMustRead, {
					n: attached.ownerMustRead,
					testId: "fleet-attach-owner-must-read"
				}) : null,
				attached?.preflight ? /* @__PURE__ */ jsx(PreflightView, {
					p: attached.preflight,
					destination: dest,
					port: portN,
					testId: "fleet-attach-preflight"
				}) : null,
				result && !result.ok ? /* @__PURE__ */ jsx("div", {
					style: { marginTop: 10 },
					children: /* @__PURE__ */ jsx(ErrorNotice, {
						message: result.code === "not_this_app" ? i18nT("pages.devFleetPage.host_other_app") : result.error || result.code,
						variant: "inline",
						testId: "fleet-attach-error"
					})
				}) : null
			]
		})]
	});
}
/**
* How often the host list and a remote pod's state are read: every 5 s while a
* launch or a remote provision is in flight, otherwise every 60 s, and never
* from a hidden tab. Each host-list read is several Security Event Log rows in
* Kiro Crew, and each remote pod read is one Run Command on the host.
*/
var HOSTS_LAUNCH_POLL_MS = 5e3;
var HOSTS_IDLE_POLL_MS = 6e4;
var isObj$1 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var str$1 = (v) => typeof v === "string" ? v : "";
var num = (v) => typeof v === "number" && Number.isFinite(v) ? v : 0;
var strings = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string" && !!x) : [];
var pairs = (v) => Object.entries(isObj$1(v) ? v : {}).flatMap(([k, x]) => str$1(x) ? [[k, str$1(x)]] : []);
function parseShapes(v) {
	if (!isObj$1(v)) return null;
	return Object.fromEntries(Object.entries(v).flatMap(([size, x]) => isObj$1(x) ? [[size, {
		machine: str$1(x.machine),
		vcpu: num(x.vcpu),
		memoryGb: num(x.memory_gb)
	}]] : []));
}
function parseHost(h) {
	if (!isObj$1(h) || !str$1(h.id)) return null;
	const steps = (Array.isArray(h.steps) ? h.steps : []).flatMap((s) => isObj$1(s) && str$1(s.key) ? [{
		key: str$1(s.key),
		label: str$1(s.label),
		state: str$1(s.state),
		detail: str$1(s.detail)
	}] : []);
	const waiting = h.awaiting_owner_signin === true || str$1(h.status) === "awaiting_signin";
	const signsIn = h.signs_in !== false;
	return {
		readFailed: h.read_failed === true,
		id: str$1(h.id),
		jobId: str$1(h.job_id),
		kind: str$1(h.kind) || "remote",
		name: str$1(h.name) || str$1(h.id),
		providerId: str$1(h.provider_id),
		profile: str$1(h.profile),
		region: str$1(h.region),
		sizeKey: str$1(h.size_key),
		status: str$1(h.status),
		steps,
		live: h.live === true,
		error: str$1(h.error),
		expiresAt: num(h.expires_at) * 1e3,
		createdAt: num(h.created_at) * 1e3,
		podNames: strings(h.pod_names),
		pods: strings(h.pod_names).length,
		signIn: signsIn ? str$1(h.sign_in) : "",
		signinFailed: h.signin_failed === true,
		removing: h.removing === true,
		removalRequestedAt: num(h.removal_requested_at) * 1e3,
		tag: str$1(h.tag),
		signedIn: signsIn && typeof h.signed_in === "boolean" ? h.signed_in : null,
		awaitingOwnerSignin: signsIn && waiting,
		signinExpiresAt: num(h.signin_expires_at) * 1e3,
		signinLapsed: signsIn && h.signin_lapsed === true,
		podKeySent: typeof h.pod_key_sent === "boolean" ? h.pod_key_sent : null,
		removalFailures: Math.max(0, Math.floor(num(h.removal_failures))),
		createdNothing: h.created_nothing === true,
		errorDetail: str$1(h.error_detail),
		forgetAllowedAt: num(h.forget_allowed_at) * 1e3,
		removalNextTryAt: num(h.removal_next_try_at) * 1e3,
		countsAgainstLimit: typeof h.counts_against_limit === "boolean" ? h.counts_against_limit : null,
		errorSource: str$1(h.error_source),
		carriesPods: h.carries_pods === true,
		bills: h.bills !== false,
		attached: h.attached === true,
		removal: h.removal === "detach" ? "detach" : "delete",
		podsRefusal: str$1(h.pods_refusal),
		signsIn,
		preflight: parsePreflight(h.preflight),
		remoteUser: str$1(h.remote_user),
		hostKeyChecked: h.host_key_checked !== false,
		port: typeof h.port === "number" && Number.isInteger(h.port) ? h.port : 0,
		keyAcknowledged: typeof h.key_acknowledged === "boolean" ? h.key_acknowledged : null,
		keyRemovePending: h.key_remove_pending === true,
		keyRemoveError: str$1(h.key_remove_error),
		keyNotice: str$1(h.key_notice),
		keyNoticeId: str$1(h.key_notice_id),
		keyNoticeUser: isObj$1(h.notice_params) ? str$1(h.notice_params.user) : "",
		mayRemain: pairs(h.may_remain)
	};
}
function parseNeed(v) {
	if (!isObj$1(v) || v.kind === void 0 || v.kind === "aws_profile") return { kind: "aws_profile" };
	const room = typeof v.max_chars === "number" && Number.isInteger(v.max_chars) && v.max_chars >= 0 ? v.max_chars : v.max_chars === null ? null : 0;
	return {
		kind: "name",
		prefix: str$1(v.prefix),
		rule: str$1(v.rule),
		maxChars: str$1(v.rule) ? room : 0
	};
}
/**
* Whether *part* is a machine name the lane takes: within its room, and the whole
* name (prefix and part) matching its rule. A rule this browser cannot compile is
* left to Kiro Crew, which checks it again on the launch.
*/
function nameFits(need, part) {
	if (need.kind !== "name") return true;
	if (!part || need.maxChars === 0 || need.maxChars !== null && part.length > need.maxChars) return false;
	try {
		return new RegExp(`^(?:${need.rule})$`).test(need.prefix + part);
	} catch {
		return true;
	}
}
/**
* A machine name the lane takes, so a name lane needs no typing: `host-` and a short
* random part, tried with and without the hyphen and in upper case, each cut to the
* lane's room; the first that fits wins, and `''` when none does. *token* is for tests.
*/
function suggestName(need, token = Math.random().toString(36).slice(2, 8)) {
	if (need.kind !== "name" || need.maxChars === 0) return "";
	const cut = (s) => need.maxChars === null ? s : s.slice(0, need.maxChars);
	return [
		`host-${token}`,
		`host${token}`,
		token,
		`HOST-${token.toUpperCase()}`,
		`HOST${token.toUpperCase()}`
	].map(cut).find((s) => nameFits(need, s)) ?? "";
}
function parseProfiles(v) {
	return (Array.isArray(v) ? v : []).flatMap((p) => isObj$1(p) && str$1(p.name) ? [{
		name: str$1(p.name),
		region: str$1(p.region),
		isDefault: p.default === true
	}] : []);
}
/** The `GET /hosts` body, or "not available" when it is not that shape. */
function parseHosts(body) {
	if (!isObj$1(body) || !Array.isArray(body.hosts) || !isObj$1(body.capabilities)) return {
		available: false,
		missing: "old_gateway"
	};
	const caps = body.capabilities;
	const lim = isObj$1(body.limits) ? body.limits : null;
	const gone = isObj$1(body.unavailable) ? body.unavailable : null;
	return {
		available: true,
		hosts: body.hosts.map(parseHost).filter((h) => !!h),
		providers: (Array.isArray(body.providers) ? body.providers : []).flatMap((p) => isObj$1(p) && str$1(p.id) ? [((sizes) => ({
			id: str$1(p.id),
			kind: str$1(p.kind),
			label: str$1(p.label) || str$1(p.id),
			shortLabel: str$1(p.short_label) || str$1(p.label) || str$1(p.id),
			profile: parseNeed(p.profile),
			apiKeySignIn: p.api_key_sign_in === true,
			carriesPods: p.carries_pods === true,
			bills: p.bills !== false,
			sizes,
			defaultSize: sizes.includes(str$1(p.default_size)) ? str$1(p.default_size) : sizes[0] ?? "",
			attach: p.attach === true,
			notice: str$1(p.notice),
			keyNotice: str$1(p.key_notice),
			noticeId: str$1(p.notice_id),
			keyNoticeId: str$1(p.key_notice_id),
			removal: p.removal === "detach" ? "detach" : "delete",
			billing: Array.isArray(p.billing) ? strings(p.billing) : null,
			shapes: parseShapes(p.shapes),
			statusCacheSecs: Math.max(0, num(p.status_cache_secs))
		}))(Array.isArray(p.sizes) ? strings(p.sizes) : strings(lim?.sizes))] : []),
		limits: lim ? {
			maxLive: num(lim.max_live_per_app),
			lifetimeHours: num(lim.lifetime_hours),
			sizes: strings(lim.sizes),
			live: num(lim.live),
			maxPodsPerHost: num(lim.max_pods_per_host),
			hasSavedKey: lim.has_saved_key === true,
			maxAttached: num(lim.max_attached_per_app),
			attached: num(lim.attached),
			hasSavedPodKey: typeof lim.has_saved_pod_key === "boolean" ? lim.has_saved_pod_key : null
		} : null,
		capabilities: {
			launch: caps.launch === true,
			registerProfile: caps.register_profile === true,
			ssh: caps.ssh === true,
			systems: strings(caps.systems),
			remotePods: caps.remote_pods === true,
			apiKeySignIn: caps.api_key_sign_in === true
		},
		unavailable: gone && str$1(gone.error) ? {
			code: str$1(gone.code),
			error: str$1(gone.error)
		} : null
	};
}
/** The `GET /api/pods/sign-in` body, or "not available" when it is not that shape. */
function parseSignIn(body) {
	if (!isObj$1(body) || body.mode !== "host" && body.mode !== "api_key" && body.mode !== "host_login") return {
		available: false,
		missing: "old_gateway"
	};
	const bool = (v) => typeof v === "boolean" ? v : null;
	let facts = null;
	if (isObj$1(body.usable)) {
		const usable = {};
		for (const m of [
			"host",
			"api_key",
			"host_login"
		]) if (typeof body.usable[m] === "boolean") usable[m] = body.usable[m];
		facts = {
			usable,
			hostSignedIn: bool(body.host_signed_in),
			lendPreview: bool(body.lend_preview),
			lendGrant: bool(body.lend_grant),
			hostLoginAllowed: bool(body.host_login_allowed),
			hostLoginLocked: bool(body.host_login_locked)
		};
	}
	return {
		available: true,
		mode: body.mode,
		hasKey: body.has_key === true,
		facts
	};
}
/** Whether this Kiro Crew offers `host_login` (pods borrow this computer's sign-in by the owner's choice). */
var offersHostLogin = (state) => !!state?.available && typeof state.facts?.usable.host_login === "boolean";
/**
* Whether *mode* will sign a pod in, THE one place the page decides it (the
* backend's `pod_sign_in.mode_status`). Kiro Crew's own per-mode status is read
* first; without it the key mode works exactly when a key is saved, and whether
* this computer's sign-in reaches a pod is unknown (`null`).
*/
function signInModeStatus(state, mode) {
	if (!state?.available) return {
		usable: null,
		reason: ""
	};
	const f = state.facts;
	const ok = f?.usable[mode];
	if (f && typeof ok === "boolean") {
		if (ok) return {
			usable: true,
			reason: ""
		};
		return {
			usable: false,
			reason: mode === "api_key" ? "no_key" : mode === "host" ? "preview_only" : f.hostLoginLocked ? "locked" : f.hostSignedIn === false ? "host_not_signed_in" : f.lendGrant === false ? "no_lend_grant" : f.hostLoginAllowed !== true ? "not_allowed" : "unknown"
		};
	}
	if (mode === "api_key") return {
		usable: state.hasKey,
		reason: state.hasKey ? "" : "no_key"
	};
	if (mode === "host_login") return {
		usable: false,
		reason: "needs_newer"
	};
	return {
		usable: null,
		reason: ""
	};
}
/** Why a route cannot be used, or null when the failure is one to show. */
function missingOf(e) {
	if (e instanceof DevFleetApiError && (e.status === 404 || e.status === 405)) return "old_gateway";
	if (e?.name === "AppApiPermissionError") return "not_approved";
	return null;
}
async function fetchHosts() {
	try {
		return parseHosts(await getGateway("/hosts"));
	} catch (e) {
		const missing = missingOf(e);
		if (missing) return {
			available: false,
			missing
		};
		throw e;
	}
}
async function fetchSignIn() {
	try {
		return parseSignIn(await getHost(SIGN_IN_PATH));
	} catch (e) {
		const missing = missingOf(e);
		if (missing) return {
			available: false,
			missing
		};
		throw e;
	}
}
/** The owner's registered AWS profiles, from the registry alone: Add host reads it when it opens. */
async function fetchRegisteredProfiles() {
	const body = await getGateway("/aws-profiles?registered=1");
	return parseProfiles(isObj$1(body) ? body.registered : null);
}
async function fetchProfileChoices() {
	const body = await getGateway("/aws-profiles");
	return {
		registered: parseProfiles(isObj$1(body) ? body.registered : null),
		unregistered: isObj$1(body) && Array.isArray(body.unregistered) ? strings(body.unregistered) : null
	};
}
function parseRemotePod(body) {
	const b = isObj$1(body) ? body : {};
	const phase = str$1(b.phase);
	return {
		readAt: Date.now(),
		status: str$1(b.status) || "down",
		health: num(b.health),
		phase,
		commit: str$1(b.commit),
		error: str$1(b.error),
		inFlight: typeof b.in_flight === "boolean" ? b.in_flight : [
			"starting",
			"receiving",
			"fetching",
			"provisioning",
			"key_wait"
		].includes(phase),
		failed: b.failed === true || phase === "failed",
		failureKind: [
			"job_gone",
			"phase_timed_out",
			"job_stopped"
		].includes(str$1(b.failure_kind)) ? str$1(b.failure_kind) : "",
		gone: ["host_restarted", "pod_stopped"].includes(str$1(b.gone)) ? str$1(b.gone) : "",
		keyDelivered: typeof b.key_delivered === "boolean" ? b.key_delivered : null,
		signInCode: str$1(b.sign_in_code),
		signInNote: str$1(b.sign_in_note),
		keyError: str$1(b.key_error),
		logTail: str$1(b.log_tail),
		signIn: str$1(b.sign_in) || null,
		signInProblem: str$1(b.sign_in_problem) || null,
		port: Number.isInteger(b.port) && b.port > 0 ? b.port : 0,
		stuck: b.stuck === true,
		stuckReason: str$1(b.stuck_reason),
		phaseSecs: num(b.phase_secs),
		send: isObj$1(b.send) ? remoteSendOf(b.send) : void 0
	};
}
/** Failed status reads in a row, by `<job_id>/<name>`; a read that answers clears it. */
var READ_MISSES = /* @__PURE__ */ new Map();
/** A pod on a remote host: its state (one Run Command on the host). */
async function fetchRemotePod(jobId, name) {
	const key = jobId + "/" + name;
	try {
		const s = parseRemotePod(await postGateway("/host-pod", {
			job_id: jobId,
			name,
			verb: "status"
		}));
		READ_MISSES.delete(key);
		return s;
	} catch (e) {
		READ_MISSES.set(key, (READ_MISSES.get(key) ?? 0) + 1);
		throw e;
	}
}
/**
* What a remote pod's read says now: its state, or `undefined` with `failed` once reads
* keep failing. One failed read keeps the last answer; from the second in a row the
* answer is no longer the pod's, and the row and the rail say its state is unknown.
*/
function remotePodRead(jobId, name, q) {
	if (!q.error) return {
		data: q.data,
		failed: false
	};
	if (!q.data || (READ_MISSES.get(jobId + "/" + name) ?? 0) >= 2) return {
		data: void 0,
		failed: true
	};
	return {
		data: q.data,
		failed: false
	};
}
/** A pod on a remote host: its log tail, then the host job's own log. */
async function fetchRemotePodLogs(jobId, name) {
	const b = await postGateway("/host-pod", {
		job_id: jobId,
		name,
		verb: "logs",
		lines: 100
	});
	return [b?.logs, b?.job_log].filter((s) => typeof s === "string" && s).join("\n");
}
/** The host list's poll interval, or false to stop: see `HOSTS_LAUNCH_POLL_MS`. */
function hostsPollMs(state, remoteInFlight, visible) {
	if (!visible || !state?.available) return false;
	return state.hosts.some(hostInProgress) || remoteInFlight ? HOSTS_LAUNCH_POLL_MS : HOSTS_IDLE_POLL_MS;
}
function podPhaseWord(s, readFailed) {
	if (!s) return readFailed ? "unknown" : "reading";
	if (s.failed || s.status === "failed") return "failed";
	if (s.status === "up" && !s.inFlight) return s.stuck ? "unknown" : "running";
	if (s.inFlight || s.stuck) return "starting";
	return "stopped";
}
/** A remote pod's poll interval, or false to stop. After a failed read it is read again
*  soon, so a pod whose reads keep failing reads unknown in seconds (`remotePodRead`). */
function remotePodPollMs(state, visible, lastFailed = false) {
	if (!visible) return false;
	return !state || state.inFlight || lastFailed ? HOSTS_LAUNCH_POLL_MS : HOSTS_IDLE_POLL_MS;
}
/** Throws the gateway's own sentence when it refuses. */
function check(r, fallback) {
	if (!r || r.ok !== true) throw new Error(r?.error || fallback);
}
/** Starts a launch; answers the new host's id (or `''` when the gateway did not name it). */
async function launchHost(req, fallbackError) {
	const r = await postGateway("/hosts", req);
	check(r, fallbackError);
	return typeof r?.host?.id === "string" ? r.host.id : "";
}
/** Removes a host Dev Fleet launched: Kiro Crew DELETES the machine. */
async function removeHost(jobId, fallbackError) {
	check(await postGateway("/hosts/remove", { job_id: jobId }), fallbackError);
}
async function registerProfile(name, region, fallbackError) {
	check(await postGateway("/aws-profiles", {
		name,
		region
	}), fallbackError);
}
/**
* Saves the pod sign-in on Kiro Crew's own route. `key` is sent only when the
* owner typed a new one, and only to that route.
*/
async function saveSignIn(mode, key, fallbackError) {
	check(await postHost(SIGN_IN_PATH, key ? {
		mode,
		key
	} : { mode }), fallbackError);
}
function refusalOf(e) {
	if (e instanceof DevFleetApiError) try {
		const b = JSON.parse(e.body);
		return {
			code: str$1(b?.code) || `http_${e.status}`,
			error: str$1(b?.error) || e.message
		};
	} catch {
		return {
			code: `http_${e.status}`,
			error: e.message
		};
	}
	return {
		code: e?.name === "AppApiPermissionError" ? "not_approved" : "failed",
		error: e instanceof Error ? e.message : String(e)
	};
}
/** The code a host waiting at `awaiting_signin` shows, on the owner's own session. */
async function fetchHostSignInCode(jobId) {
	try {
		const b = await postHostSignIn(jobId);
		const s = isObj$1(b) && isObj$1(b.signin) ? b.signin : null;
		if (s && str$1(s.code) && /^https:\/\//.test(str$1(s.url))) return {
			url: str$1(s.url),
			code: str$1(s.code),
			shownAt: num(s.shown_at) * 1e3
		};
		return {
			code: "unreadable",
			error: ""
		};
	} catch (e) {
		return refusalOf(e);
	}
}
/** Ask Kiro Crew for a new code for a waiting host. */
async function restartHostSignIn(jobId) {
	try {
		await postHostSignIn(jobId, true);
		return null;
	} catch (e) {
		return refusalOf(e);
	}
}
/** Removes the saved pod key; Kiro Crew then sets the mode back to `host`. */
async function removeSignInKey(fallbackError) {
	check(await postHost(SIGN_IN_REMOVE_PATH, {}), fallbackError);
}
/** How often, and for how long, Add host reads a new host while its preflight runs. */
var PREFLIGHT_POLL_MS = 1500;
var PREFLIGHT_WAIT_MS = 3e4;
/**
* Whether a new host's preflight refused it: `null` while it runs, `''` once it passed
* (or the lane has none, or the launch moved past it), else Kiro Crew's reason. Only a
* failure Kiro Crew proved made nothing (`createdNothing`) is a refusal; any other failure
* stays on the rail as a failed host.
*/
function preflightRefusal(h) {
	if (!h) return "";
	if (h.createdNothing && h.status === "failed") return h.error;
	const step = h.steps.find((s) => s.key === "preflight");
	if (!step || !["pending", "running"].includes(h.status)) return "";
	return step.state === "pending" || step.state === "active" ? null : "";
}
/** Reads the hosts until *jobId*'s preflight is decided (`preflightRefusal`), or the wait ends (`''`). */
async function awaitPreflight(jobId, pollMs = PREFLIGHT_POLL_MS, waitMs = PREFLIGHT_WAIT_MS) {
	const until = Date.now() + waitMs;
	for (;;) {
		let verdict = "";
		try {
			const state = await fetchHosts();
			verdict = state.available ? preflightRefusal(state.hosts.find((h) => h.id === jobId || h.jobId === jobId)) : "";
		} catch {
			verdict = "";
		}
		if (verdict !== null || Date.now() + pollMs > until) return verdict ?? "";
		await new Promise((r) => setTimeout(r, pollMs));
	}
}
/**
* Forgets a host whose removal keeps failing, on Kiro Crew's own route and the owner's
* session. Kiro Crew stops tracking it although it may still exist; `mayRemain` names
* what to check by hand. Refused before its time (`launch_job_kept`, with when).
*/
async function forgetHost(jobId) {
	try {
		const b = await postHostForget(jobId);
		if (!isObj$1(b) || b.forgotten !== true) return {
			ok: false,
			code: "unreadable",
			error: "",
			forgetAllowedAt: 0
		};
		return {
			ok: true,
			mayRemain: pairs(b.may_remain)
		};
	} catch (e) {
		let at = 0;
		if (e instanceof DevFleetApiError) try {
			at = num(JSON.parse(e.body)?.forget_allowed_at) * 1e3;
		} catch {}
		return {
			ok: false,
			...refusalOf(e),
			forgetAllowedAt: at
		};
	}
}
function hostPhase(h) {
	if (h.kind === "local") return "online";
	if (h.readFailed) return "unreachable";
	if (h.createdNothing) return "nothing_created";
	if (h.removing) return h.removalFailures > 0 ? "removal_failed" : "removing";
	if (h.awaitingOwnerSignin) return "needs_sign_in";
	if (h.status === "done" && h.live && (h.signinLapsed || h.signedIn === false) && h.signIn !== "skip" && h.signIn !== "") return "online_unsigned";
	switch (h.status) {
		case "pending":
		case "running": return "starting";
		case "awaiting_signin": return "needs_sign_in";
		case "done": return !h.live ? "stopped" : h.signinFailed ? "online_unsigned" : h.unreachable ? "unreachable" : "online";
		case "failed": return "failed";
		case "cancelled": return "cancelled";
		default: return "unknown";
	}
}
/**
* How many of *hosts* count against the app's host limit as the rail shows them: up or on
* their way, not one that made nothing, and not *except* (a launch whose preflight Add
* host still waits for). Kiro Crew's `limits.live` can count a launch for a moment
* before its preflight decides; the page never says the limit is reached on that alone.
*/
function railLiveCount(hosts, except = "") {
	return hosts.filter((h) => h.kind !== "local" && !h.attached && (h.countsAgainstLimit ?? (h.live && !h.createdNothing)) && !(except && (h.id === except || h.jobId === except))).length;
}
/** Whether a host is still being launched or removed, so the list is read again soon. */
var hostInProgress = (h) => h.removing || [
	"pending",
	"running",
	"awaiting_signin"
].includes(h.status);
/** Whether a host takes a pod start: its lane carries pods, and it is up and not being removed. */
var hostTakesPods = (h) => h.kind === "local" || h.carriesPods && !h.removing && h.status === "done" && h.live;
/** Whether a remote host has room for one more pod; `true` when the limit is unknown. */
var hostHasPodRoom = (h, maxPodsPerHost, name) => !maxPodsPerHost || h.podNames.includes(name) || h.podNames.length < maxPodsPerHost;
/** Close the link Open made to a remote pod, without stopping the pod. */
async function closeRemoteLink(jobId, name) {
	const b = await postGateway("/host-pod", {
		job_id: jobId,
		name,
		verb: "close"
	});
	if (!b?.ok) throw new Error(b?.error || "close failed");
	return b.closed === true;
}
/** The step a launch is on, if any. */
var activeStep = (h) => h.steps.find((s) => s.state === "active");
var TONES = {
	online: "ok",
	online_unsigned: "warn",
	unreachable: "warn",
	starting: "warn",
	removing: "muted",
	removal_failed: "danger",
	nothing_created: "muted",
	needs_sign_in: "warn",
	failed: "danger",
	stopped: "muted",
	cancelled: "muted",
	unknown: "muted"
};
var hostTone = (p) => TONES[p];
/**
* A worktree row as it shows on a remote host: running while its pod is up or
* on its way up there, with the host's health and no local port (the pod's
* port is on the host; Open reaches it through a forward).
*/
function remoteRow(w, s, hostName, linkExpiresAt = 0, shipped, readFailed = false, hostRemoving = false, podKeySaved = false) {
	const unreported = !!s && s.status === "up" && !s.inFlight && !s.signIn && podKeySaved;
	return {
		...w,
		running: s ? s.status === "up" || s.inFlight || s.stuck : true,
		health: s?.health ?? 0,
		port: void 0,
		pod_resources: void 0,
		remote_reading: hostRemoving ? "host_removing" : s ? void 0 : readFailed ? "unread" : "pending",
		pod_sign_in: keyOf(s, shipped?.send).signedOut || unreported ? "none" : s?.signIn ?? void 0,
		remote_port: s?.port || void 0,
		pod_sign_in_note: keyOf(s, shipped?.send).note || void 0,
		pod_sign_in_problem: s?.signInProblem ?? void 0,
		remote_host: hostName,
		remote_link_expires: linkExpiresAt || void 0,
		remote_phase: s?.phase || void 0,
		remote_commit: s?.commit || shipped?.commit || void 0,
		remote_dirty: shipped?.dirty,
		remote_send: s?.send ?? shipped?.send,
		remote_send_fresh: !!shipped?.send && !!shipped.at && (!s || s.readAt < shipped.at + 3e3)
	};
}
/** How a remote pod signs in with the pods' key, from its status, else from its start. */
function keyOf(s, shipped) {
	const send = s?.send ?? shipped;
	const delivered = s?.keyDelivered ?? send?.keyDelivered ?? null;
	const code = (s?.keyDelivered != null ? s.signInCode : send?.signInCode) ?? "";
	const note = (s?.keyDelivered != null ? s.signInNote : "") || send?.signInNote || "";
	return {
		signedOut: delivered === false && code !== "pod_key_pending",
		note
	};
}
/**
* Whether a running worktree's pod is on `hostId`. The fleet payload names no
* host yet, so a pod with no `host` is on this computer (`localId`).
*/
function podIsOnHost(w, hostId, localId) {
	const host = w.host;
	return (typeof host === "string" && host ? host : localId) === hostId;
}
/** A remote start's answer as the row keeps it. */
function remoteSendOf(r) {
	if (!r || typeof r.mode !== "string" || !r.mode) return void 0;
	const n = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
	const timings = {};
	if (r.timings && typeof r.timings === "object") {
		for (const [k, v] of Object.entries(r.timings)) if (n(v) || v === 0) timings[k] = n(v);
	}
	return {
		mode: r.mode,
		pack: typeof r.pack === "string" ? r.pack : "",
		bytes: n(r.sent_bytes),
		seconds: n(r.seconds),
		timings,
		note: typeof r.pack_note === "string" ? r.pack_note : "",
		outcome: typeof r.outcome === "string" && r.outcome ? r.outcome : "starting",
		keyDelivered: typeof r.key_delivered === "boolean" ? r.key_delivered : null,
		signInCode: typeof r.sign_in_code === "string" ? r.sign_in_code : "",
		signInNote: typeof r.sign_in_note === "string" ? r.sign_in_note : ""
	};
}
// src/DevFleetPageHosts.tsx
/**
* The hosts rail on the left of the page: the machines pods run on, with this
* computer always first, the Add host entry, and the pod sign-in entry. What
* the gateway lists comes through `devFleetHosts.ts`; a gateway without those
* routes leaves only this computer.
*
* A remote host shows where its launch is (the step it is on), that it is
* online, that it is up but not signed in (the saved key's hand-over failed,
* with the reason), or its one-line error, and when Kiro Crew removes it. Its
* count is the pods Dev Fleet runs there.
*
* A host waiting for the owner's code sign-in shows the code and its link on its row,
* read from Kiro Crew's own route on the owner's session, with the time left (Kiro Crew
* keeps one code for 150 seconds). When nobody approved it in time the host is up and not
* signed in, and **Show a new code** asks Kiro Crew for another.
*
* A launch Kiro Crew proved made nothing reads "Nothing created", counts for nothing,
* and Remove drops it at once. A host whose removal keeps failing says so with the whole
* reason in Details and, once Kiro Crew allows it, **Forget** for the owner (before
* then, from when). After a forget the rail lists what may still be in the cloud, to
* copy and check by hand.
*/
var TONE_COLOR = {
	ok: "var(--ok)",
	warn: "var(--warn)",
	danger: "var(--danger)",
	muted: "var(--muted)"
};
var PHASE_LABEL = {
	online: () => i18nT("pages.devFleetPage.host_online"),
	online_unsigned: () => i18nT("pages.devFleetPage.host_up_unsigned"),
	unreachable: () => i18nT("pages.devFleetPage.pod_state_unknown"),
	removing: () => i18nT("pages.devFleetPage.host_removing_state"),
	removal_failed: () => i18nT("pages.devFleetPage.host_removal_failed"),
	nothing_created: () => i18nT("pages.devFleetPage.host_nothing_created"),
	starting: () => i18nT("pages.devFleetPage.host_starting"),
	needs_sign_in: () => i18nT("pages.devFleetPage.host_needs_sign_in"),
	stopped: () => i18nT("pages.devFleetPage.host_stopped"),
	failed: () => i18nT("pages.devFleetPage.host_failed"),
	cancelled: () => i18nT("pages.devFleetPage.host_cancelled"),
	unknown: (status) => status
};
var STEP_LABEL$1 = {
	preflight: () => i18nT("pages.devFleetPage.step_preflight"),
	provision: () => i18nT("pages.devFleetPage.step_provision"),
	signin: () => i18nT("pages.devFleetPage.step_signin"),
	connect: () => i18nT("pages.devFleetPage.step_connect")
};
/** A launch step in the reader's language; a step the page does not know keeps Kiro Crew's label. */
var stepLabel = (s) => STEP_LABEL$1[s.key] ? STEP_LABEL$1[s.key]() : s.label || s.key;
function KindIcon({ kind, size = 15 }) {
	const props = {
		size,
		className: "lucide-inline",
		"aria-hidden": true,
		style: { flex: "none" }
	};
	if (kind === "local") return /* @__PURE__ */ jsx(Monitor, { ...props });
	if (kind === "aws_ec2" || kind === "ec2") return /* @__PURE__ */ jsx(Cloud, { ...props });
	return /* @__PURE__ */ jsx(Server, { ...props });
}
var podCount = (n) => i18nT("pages.devFleetPage.host_pods", {
	count: n,
	n: fmtNumber$1(n)
});
var podCountOf = (n, max) => i18nT("pages.devFleetPage.host_pods_of_max", {
	n: fmtNumber$1(n),
	max: fmtNumber$1(max)
});
/**
* The second line of a remote host: its state in words, with the step a launch is on and
* how long it has run ("Starting: Provisioning, 6 min"), or what else a person needs
* (the retry count, when it goes, that the pod key went along). A failed host's reason
* is its first sentence here; the rest is in Details under the row. A lapsed code is said
* only when there is no reason.
*/
function hostLine(h, phase, statusText, now) {
	const step = activeStep(h);
	if (phase === "starting") {
		if (!step) return statusText;
		const what = step.detail || stepLabel(step);
		const elapsed = h.createdAt > 0 ? i18nT("pages.devFleetPage.host_elapsed_min", { n: fmtNumber$1(Math.max(1, Math.round((now - h.createdAt) / 6e4))) }) : "";
		return elapsed ? i18nT("pages.devFleetPage.host_state_step", {
			state: statusText,
			step: what,
			elapsed
		}) : i18nT("pages.devFleetPage.host_state_step_only", {
			state: statusText,
			step: what
		});
	}
	if (phase === "removing" && h.removalRequestedAt > 0) return i18nT("pages.devFleetPage.host_removing_for", { n: fmtNumber$1(Math.max(0, Math.round((now - h.removalRequestedAt) / 1e3))) });
	const parts = [statusText];
	const goes = h.expiresAt > 0 ? i18nT("pages.devFleetPage.host_removed_when", { when: fmtRelative(h.expiresAt) }) : "";
	if (phase === "online_unsigned") parts.push(goes);
	if (phase === "removal_failed") {
		parts.push(i18nT("pages.devFleetPage.host_removal_retry", { n: fmtNumber$1(h.removalFailures) }));
		if (h.removalNextTryAt > now) parts.push(i18nT("pages.devFleetPage.host_removal_next", { when: fmtRelative(h.removalNextTryAt) }));
	} else if ((phase === "failed" || phase === "online_unsigned") && h.error) parts.push(reasonSummary(h.error, 90));
	if (phase === "failed" && (h.live || h.countsAgainstLimit === true)) parts.push(i18nT("pages.devFleetPage.host_failed_still_bills"));
	else if (phase === "online_unsigned" && h.signinLapsed && !h.error) parts.push(i18nT("pages.devFleetPage.host_code_lapsed"));
	if (h.podKeySent === true && (phase === "online" || phase === "online_unsigned")) parts.push(i18nT("pages.devFleetPage.host_pod_key_sent"));
	if (phase === "online") parts.push(goes);
	return parts.filter(Boolean).join(" · ");
}
/**
* A waiting host's code and link, with the time left, or "Show a new code" once it lapsed.
* The code is read from Kiro Crew's own route on the owner's session, once per code.
*/
function HostSignInCodeBlock({ host, onChanged }) {
	const job = host.jobId || host.id;
	const [got, setGot] = useState(null);
	const [now, setNow] = useState(() => Date.now());
	const [busy, setBusy] = useState(false);
	const waiting = host.awaitingOwnerSignin;
	useEffect(() => {
		if (!waiting) {
			setGot(null);
			return;
		}
		let live = true;
		fetchHostSignInCode(job).then((r) => {
			if (live) setGot(r);
		});
		return () => {
			live = false;
		};
	}, [
		job,
		waiting,
		host.signinExpiresAt
	]);
	useEffect(() => {
		if (!waiting) return;
		const t = setInterval(() => setNow(Date.now()), 1e3);
		return () => clearInterval(t);
	}, [waiting]);
	async function newCode() {
		setBusy(true);
		const refused = await restartHostSignIn(job);
		setBusy(false);
		if (refused) setGot(refused);
		onChanged?.();
	}
	const code = got && "url" in got ? got : null;
	const refused = got && !("url" in got) ? got : null;
	const until = host.signinExpiresAt || (code?.shownAt ? code.shownAt + 15e4 : 0);
	const left = until ? Math.max(0, Math.ceil((until - now) / 1e3)) : null;
	const refusalText = !refused ? "" : refused.code === "signin_already_complete" ? i18nT("pages.devFleetPage.host_code_signed_in") : refused.code === "no_signin_pending" ? i18nT("pages.devFleetPage.host_code_not_waiting") : refused.error || i18nT("pages.devFleetPage.host_code_unreadable");
	return /* @__PURE__ */ jsxs("div", {
		className: "dfl-codebox",
		"data-testid": `fleet-host-code-${host.id}`,
		children: [
			waiting && code ? /* @__PURE__ */ jsxs(Fragment, { children: [
				/* @__PURE__ */ jsx("span", {
					className: "dfl-mut",
					style: { whiteSpace: "normal" },
					children: i18nT("pages.devFleetPage.host_code_help")
				}),
				/* @__PURE__ */ jsx("span", {
					className: "dfl-code",
					"data-testid": "host-code-value",
					children: code.code
				}),
				/* @__PURE__ */ jsx("a", {
					href: code.url,
					target: "_blank",
					rel: "noopener noreferrer",
					"data-testid": "host-code-link",
					children: i18nT("pages.devFleetPage.host_code_open")
				}),
				left !== null ? /* @__PURE__ */ jsx("span", {
					className: "dfl-mut",
					role: "timer",
					"data-testid": "host-code-left",
					children: left > 0 ? i18nT("pages.devFleetPage.host_code_left", { n: fmtNumber$1(left) }) : i18nT("pages.devFleetPage.host_code_ran_out")
				}) : null
			] }) : null,
			waiting && !got ? /* @__PURE__ */ jsx("span", {
				className: "dfl-mut",
				role: "status",
				children: "…"
			}) : null,
			refused ? /* @__PURE__ */ jsxs("span", {
				className: "dfl-mut",
				style: { whiteSpace: "normal" },
				"data-testid": "host-code-refused",
				children: [
					refusalText,
					" ",
					/* @__PURE__ */ jsx("a", {
						href: "/settings/instances",
						target: "_blank",
						rel: "noopener noreferrer",
						"data-testid": "host-code-settings",
						children: i18nT("pages.devFleetPage.host_code_settings")
					})
				]
			}) : null,
			!waiting ? /* @__PURE__ */ jsxs(Btn, {
				onClick: () => {
					newCode();
				},
				disabled: busy,
				"aria-busy": busy,
				"data-testid": "host-code-new",
				children: [
					/* @__PURE__ */ jsx(KeyRound, {
						size: 13,
						className: "lucide-inline",
						"aria-hidden": true
					}),
					" ",
					i18nT("pages.devFleetPage.host_code_new")
				]
			}) : null
		]
	});
}
/** A remote host's second line; a launch's or a removal's elapsed time moves while it is on screen. */
function HostLineText({ h, phase, statusText, tone }) {
	const [now, setNow] = useState(() => Date.now());
	const tick = phase === "starting" ? 15e3 : phase === "removing" ? 5e3 : phase === "removal_failed" ? 3e4 : 0;
	useEffect(() => {
		if (!tick) return;
		setNow(Date.now());
		const t = setInterval(() => setNow(Date.now()), tick);
		return () => clearInterval(t);
	}, [tick]);
	return /* @__PURE__ */ jsx("span", {
		className: "dfl-hsub",
		"data-tone": tone,
		"data-testid": `fleet-host-line-${h.id}`,
		children: hostLine(h, phase, statusText, now)
	});
}
/**
* An attached host's Details: its preflight (the one sentence, the host-key command, the
* lax-key line), never at rest, and Check again, which runs Kiro Crew's preflight again on
* its own route and shows the new one here.
*/
function AttachedHostDetails({ h, onChecked, podsUseKey }) {
	const [pre, setPre] = useState(h.preflight);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const fromHost = () => h.keyNotice || h.keyNoticeId ? {
		text: h.keyNotice,
		id: h.keyNoticeId,
		user: h.keyNoticeUser || h.remoteUser
	} : void 0;
	const [keyNotice, setKeyNotice] = useState(fromHost);
	const [acked, setAcked] = useState(false);
	const [mustRead, setMustRead] = useState(void 0);
	useEffect(() => {
		setPre(h.preflight);
	}, [h.preflight]);
	useEffect(() => {
		setKeyNotice(fromHost());
	}, [
		h.keyNotice,
		h.keyNoticeId,
		h.keyNoticeUser
	]);
	const offerKey = !!podsUseKey && h.keyAcknowledged === false && !acked && !!keyNotice;
	async function check(notice) {
		setBusy(true);
		setError("");
		setMustRead(void 0);
		const r = await checkAttached(h.jobId || h.id, notice);
		setBusy(false);
		if (r.ok) {
			if (r.preflight) setPre(r.preflight);
			if (notice) {
				if (r.ownerMustRead) setMustRead(r.ownerMustRead);
				else setAcked(true);
			}
			onChecked?.();
		} else if (r.code === "not_acknowledged" && r.notice) setKeyNotice(r.notice);
		else setError(r.code === "not_this_app" ? i18nT("pages.devFleetPage.host_other_app") : r.error || r.code);
	}
	return /* @__PURE__ */ jsxs("details", {
		className: "dfl-details dfl-hdetails",
		"data-testid": `fleet-host-attach-details-${h.id}`,
		children: [
			/* @__PURE__ */ jsx("summary", { children: i18nT("pages.devFleetPage.reason_details") }),
			pre ? /* @__PURE__ */ jsx(PreflightView, {
				p: pre,
				destination: h.profile,
				port: h.port,
				testId: `fleet-host-preflight-${h.id}`,
				keyNotChecked: !h.hostKeyChecked,
				inDetails: true
			}) : null,
			h.keyRemovePending ? /* @__PURE__ */ jsx("pre", {
				className: "dfl-details-pre",
				"data-testid": `fleet-host-key-remove-${h.id}`,
				children: [i18nT("pages.devFleetPage.key_remove_pending"), h.keyRemoveError].filter(Boolean).join(": ")
			}) : null,
			offerKey && keyNotice ? /* @__PURE__ */ jsx("p", {
				className: "dfl-note",
				role: "note",
				style: { paddingLeft: 0 },
				"data-testid": `fleet-host-key-notice-${h.id}`,
				children: noticeText(keyNotice.id, keyNotice.user, keyNotice.text)
			}) : null,
			mustRead ? /* @__PURE__ */ jsx(OwnerMustRead, {
				n: mustRead,
				testId: `fleet-host-owner-must-read-${h.id}`
			}) : null,
			/* @__PURE__ */ jsxs("div", {
				className: "dfl-line2",
				style: { paddingLeft: 0 },
				children: [/* @__PURE__ */ jsx(Btn, {
					onClick: () => {
						check();
					},
					disabled: busy,
					"aria-busy": busy,
					"data-testid": `fleet-host-check-${h.id}`,
					children: i18nT("pages.devFleetPage.sign_in_recheck")
				}), offerKey ? /* @__PURE__ */ jsx(Btn, {
					onClick: () => {
						check(keyNotice);
					},
					disabled: busy,
					"aria-busy": busy,
					"data-testid": `fleet-host-key-ack-${h.id}`,
					children: i18nT("pages.devFleetPage.key_acknowledge")
				}) : null]
			}),
			error ? /* @__PURE__ */ jsx("p", {
				className: "dfl-warnline",
				role: "alert",
				style: { paddingLeft: 0 },
				"data-testid": `fleet-host-check-error-${h.id}`,
				children: error
			}) : null
		]
	});
}
/** **Forget** once Kiro Crew allows it, else from when; the time moves while it is on screen. */
function ForgetAction({ h, busy, onForget }) {
	const [now, setNow] = useState(() => Date.now());
	const waiting = h.forgetAllowedAt > now;
	useEffect(() => {
		if (!waiting) return;
		const t = setInterval(() => setNow(Date.now()), 15e3);
		return () => clearInterval(t);
	}, [waiting]);
	if (!waiting) return /* @__PURE__ */ jsx(Btn, {
		onClick: () => onForget(h),
		disabled: busy,
		"aria-busy": busy,
		"data-testid": `fleet-host-forget-${h.id}`,
		children: i18nT("pages.devFleetPage.host_forget")
	});
	return /* @__PURE__ */ jsx("span", {
		className: "dfl-hsub",
		"data-testid": `fleet-host-forget-at-${h.id}`,
		children: i18nT("pages.devFleetPage.host_forget_at", { when: fmtRelative(h.forgetAllowedAt) })
	});
}
/**
* What a failed removal may have left in the cloud, from Kiro Crew's `may_remain`: one
* `name: value` line each, then its own sentence for deleting them by hand.
*/
function mayRemainText(names) {
	const byHand = names.find(([k]) => k === "delete_by_hand")?.[1] ?? "";
	return [...names.filter(([k]) => k !== "delete_by_hand").map(([k, v]) => `${k}: ${v}`), byHand].filter(Boolean).join("\n");
}
/** The rail: hosts, Add host and pod sign-in. */
function DevFleetHostRail({ localId, localPods, remotes, hostsError, selected, onSelect, onAddHost, onRemoveHost, removing, signIn, onSignIn, maxPodsPerHost = 0, onSignInChanged, onForgetHost, forgotten, onDismissForgotten }) {
	const signInLabel = !signIn ? "…" : signIn.available ? i18nT(signIn.mode === "api_key" ? "pages.devFleetPage.sign_in_api_key" : signIn.mode === "host_login" ? "pages.devFleetPage.sign_in_host_login" : offersHostLogin(signIn) ? "pages.devFleetPage.sign_in_not_set_up" : "pages.devFleetPage.sign_in_host") : i18nT("pages.devFleetPage.set_up");
	return /* @__PURE__ */ jsxs("aside", {
		className: "dfl-rail",
		"aria-labelledby": "dfl-hosts-title",
		"data-testid": "fleet-host-rail",
		children: [
			/* @__PURE__ */ jsx("h2", {
				className: "dfl-lab",
				id: "dfl-hosts-title",
				children: i18nT("pages.devFleetPage.hosts")
			}),
			/* @__PURE__ */ jsxs("ul", {
				className: "dfl-hosts",
				children: [/* @__PURE__ */ jsx("li", {
					className: "dfl-hostrow",
					"data-testid": "fleet-host-local",
					children: /* @__PURE__ */ jsxs("button", {
						type: "button",
						className: "dfl-host",
						"aria-pressed": selected === localId,
						onClick: () => onSelect(localId),
						children: [/* @__PURE__ */ jsxs("span", {
							className: "dfl-hlead",
							children: [/* @__PURE__ */ jsx("span", {
								className: "dfl-dot",
								style: { background: TONE_COLOR.ok },
								"aria-hidden": true
							}), /* @__PURE__ */ jsx(KindIcon, { kind: "local" })]
						}), /* @__PURE__ */ jsxs("span", {
							className: "dfl-hname",
							children: [/* @__PURE__ */ jsx("span", {
								className: "dfl-hn",
								children: i18nT("pages.devFleetPage.this_computer")
							}), /* @__PURE__ */ jsx("span", {
								className: "dfl-hsub",
								children: localPods === null ? i18nT("pages.devFleetPage.host_pods_unknown") : podCount(localPods)
							})]
						})]
					})
				}), remotes.map((h) => {
					const phase = hostPhase(h);
					const tone = hostTone(phase);
					const statusText = PHASE_LABEL[phase](h.status);
					const count = phase === "nothing_created" ? "" : maxPodsPerHost ? podCountOf(h.pods, maxPodsPerHost) : podCount(h.pods);
					const both = (h.errorDetail && h.errorDetail !== h.error ? [h.error, h.errorDetail] : [h.error]).filter(Boolean).join("\n\n");
					const failedDetails = phase === "removal_failed" || phase === "nothing_created" ? both : (phase === "failed" || phase === "online_unsigned") && h.error ? h.errorDetail ? both : splitReason(h.error, 90).details : "";
					return /* @__PURE__ */ jsxs("li", {
						className: "dfl-hostrow",
						"data-testid": `fleet-host-${h.id}`,
						"data-phase": phase,
						"data-removable": h.removing ? void 0 : "",
						children: [
							/* @__PURE__ */ jsxs("button", {
								type: "button",
								className: "dfl-host",
								"aria-pressed": selected === h.id,
								onClick: () => onSelect(h.id),
								title: h.name,
								children: [/* @__PURE__ */ jsxs("span", {
									className: "dfl-hlead",
									children: [/* @__PURE__ */ jsx("span", {
										className: "dfl-dot",
										style: { background: TONE_COLOR[tone] },
										"aria-hidden": true
									}), /* @__PURE__ */ jsx(KindIcon, { kind: h.kind })]
								}), /* @__PURE__ */ jsxs("span", {
									className: "dfl-hname",
									children: [
										/* @__PURE__ */ jsx("span", {
											className: "dfl-hn",
											children: h.name
										}),
										/* @__PURE__ */ jsx(HostLineText, {
											h,
											phase,
											statusText,
											tone
										}),
										count ? /* @__PURE__ */ jsx("span", {
											className: "dfl-hsub",
											children: count
										}) : null,
										h.attached && h.preflight && !h.preflight.ok ? /* @__PURE__ */ jsx("span", {
											className: "dfl-tag",
											"data-tone": "warn",
											"data-testid": `fleet-host-not-ready-${h.id}`,
											children: i18nT("pages.devFleetPage.not_ready")
										}) : null,
										h.attached && h.keyRemovePending ? /* @__PURE__ */ jsx("span", {
											className: "dfl-tag",
											"data-tone": "warn",
											title: h.keyRemoveError || void 0,
											"data-testid": `fleet-host-key-pending-${h.id}`,
											children: i18nT("pages.devFleetPage.key_remove_pending")
										}) : null
									]
								})]
							}),
							h.removing ? null : /* @__PURE__ */ jsx("button", {
								type: "button",
								className: "dfl-x",
								"aria-label": i18nT(h.removal === "detach" ? "pages.devFleetPage.detach_host_name" : "pages.devFleetPage.remove_host_name", { name: h.name }),
								title: i18nT(h.removal === "detach" ? "pages.devFleetPage.detach_host_name" : "pages.devFleetPage.remove_host_name", { name: h.name }),
								disabled: !!removing[h.id],
								onClick: () => onRemoveHost(h),
								children: /* @__PURE__ */ jsx(X, {
									size: 14,
									className: "lucide-inline",
									"aria-hidden": true
								})
							}),
							phase === "removal_failed" && h.forgetAllowedAt > 0 && onForgetHost ? /* @__PURE__ */ jsx("div", {
								className: "dfl-codebox",
								"data-testid": `fleet-host-forget-row-${h.id}`,
								children: /* @__PURE__ */ jsx(ForgetAction, {
									h,
									busy: !!removing[h.id],
									onForget: onForgetHost
								})
							}) : null,
							h.attached && !h.removing ? /* @__PURE__ */ jsx(AttachedHostDetails, {
								h,
								onChecked: onSignInChanged,
								podsUseKey: !!signIn?.available && signIn.mode === "api_key" && signIn.hasKey
							}) : null,
							failedDetails ? /* @__PURE__ */ jsxs("details", {
								className: "dfl-details dfl-hdetails",
								"data-testid": `fleet-host-details-${h.id}`,
								children: [/* @__PURE__ */ jsx("summary", { children: i18nT("pages.devFleetPage.reason_details") }), /* @__PURE__ */ jsx("pre", {
									className: "dfl-details-pre",
									children: failedDetails
								})]
							}) : null,
							(phase === "needs_sign_in" || phase === "online_unsigned" && h.signinLapsed) && !h.removing ? /* @__PURE__ */ jsx(HostSignInCodeBlock, {
								host: h,
								onChanged: onSignInChanged
							}) : null
						]
					}, h.id);
				})]
			}),
			forgotten ? /* @__PURE__ */ jsxs("div", {
				className: "dfl-note",
				role: "status",
				"data-testid": "fleet-host-forgotten",
				children: [
					forgotten.bills !== false ? /* @__PURE__ */ jsx("span", { children: i18nT("pages.devFleetPage.host_may_remain") }) : null,
					/* @__PURE__ */ jsx("pre", {
						className: "dfl-details-pre",
						"data-testid": "fleet-host-may-remain",
						children: mayRemainText(forgotten.mayRemain)
					}),
					/* @__PURE__ */ jsx(Btn, {
						onClick: () => onDismissForgotten?.(),
						children: i18nT("pages.devFleetPage.dismiss")
					})
				]
			}) : null,
			hostsError ? /* @__PURE__ */ jsx("div", {
				style: { marginTop: 8 },
				children: /* @__PURE__ */ jsx(ErrorNotice, {
					title: i18nT("pages.devFleetPage.hosts_unavailable"),
					message: hostsError,
					variant: "inline",
					testId: "fleet-hosts-error"
				})
			}) : null,
			/* @__PURE__ */ jsxs("button", {
				type: "button",
				className: "dfl-add",
				onClick: onAddHost,
				"aria-haspopup": "dialog",
				children: [/* @__PURE__ */ jsx(Plus, {
					size: 14,
					className: "lucide-inline",
					"aria-hidden": true
				}), i18nT("pages.devFleetPage.add_host")]
			}),
			/* @__PURE__ */ jsx("h2", {
				className: "dfl-lab dfl-lab-gap",
				id: "dfl-sign-in-title",
				children: i18nT("pages.devFleetPage.pod_sign_in")
			}),
			/* @__PURE__ */ jsxs("button", {
				type: "button",
				className: "dfl-host",
				onClick: onSignIn,
				"aria-haspopup": "dialog",
				"aria-describedby": "dfl-sign-in-title",
				"data-testid": "fleet-sign-in-open",
				children: [
					/* @__PURE__ */ jsx(KeyRound, {
						size: 15,
						className: "lucide-inline",
						"aria-hidden": true,
						style: { flex: "none" }
					}),
					/* @__PURE__ */ jsx("span", {
						className: "dfl-hname",
						children: signInLabel
					}),
					/* @__PURE__ */ jsx("small", { children: /* @__PURE__ */ jsx(ChevronRight, {
						size: 14,
						className: "lucide-inline",
						"aria-hidden": true
					}) })
				]
			})
		]
	});
}
// src/DevFleetPageHostDialogs.tsx
/**
* The two dialogs the hosts rail opens: Add host and Pod sign-in. Both are
* driven by what the gateway reports (`devFleetHosts.ts`). On a gateway without
* those routes, each dialog opens, says in one line what is missing, and keeps
* its action disabled.
*
* Add host is one step from an AWS profile (see `AddHostDialog`). What the lane's
* `profile` is comes from its row: an AWS profile (registered, or one this computer
* has, which Add host registers), or a machine name, shown after the prefix Kiro Crew
* adds and held to the lane's length and rule. Size, name and lifetime are Options,
* closed, with the defaults chosen. Then how the host signs in to Kiro, one of three:
* this computer's saved Kiro API key (offered where the gateway takes `sign_in`, the
* lane's row says `api_key_sign_in` and `limits.has_saved_key`; the default then),
* a code the owner approves once the host is up (the host waits at
* `awaiting_signin`, and the rail's Show sign-in code shows it), or not signed in.
*
* Pod sign-in offers two choices: **This computer's Kiro Crew sign-in** (`host_login`,
* which the owner's own request turns on the first time) and **Kiro API key**. Each says
* from Kiro Crew's `usable` whether it will really sign a pod in and, when not, the one
* thing to do: sign in on this computer (with a re-check), type a key, approve the lend
* grant on the Apps page, or nothing (locked by this build). The old `host` mode is never
* offered: saved, it reads "not set up". On a Kiro Crew that does not report `usable`
* the two choices are this computer's sign-in as before (`host`) and the key, and the
* dialog says what the first needs (`signInModeStatus`).
*
* The API key is typed into a password field and sent once, straight to Kiro
* Crew's own pod sign-in route; it is never shown again: the route only says
* whether one is saved.
*/
var errText$1 = (e) => e instanceof Error ? e.message : String(e);
/** How a checkout came to be in use when it is the owner's own choice (backend `OWNER_SOURCES`). */
var OWNER_SOURCES = [
	"env",
	"chosen",
	"config"
];
/**
* The owner picks the checkout the app acts on: one it found (the one in use, the folder
* Kiro Crew runs from, ones chosen before), or a typed path. Kiro Crew checks the path and
* keeps the choice in this app's sealed record; only the owner's page reaches it. Choosing
* the folder Kiro Crew runs from is allowed, with its one risk line at the choice.
*/
function CheckoutDialog({ open, onClose, onChosen }) {
	const uid = useId();
	const [choices, setChoices] = useState(null);
	const [readError, setReadError] = useState(null);
	const [picked, setPicked] = useState("");
	const [typed, setTyped] = useState("");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState(null);
	useEffect(() => {
		if (!open) return;
		let live = true;
		setReadError(null);
		fetchCheckoutChoices().then((c) => {
			if (live) {
				setChoices(c);
				setPicked(c.current);
			}
		}).catch((e) => {
			if (live) setReadError(errText$1(e));
		});
		return () => {
			live = false;
		};
	}, [open]);
	const path = typed.trim() || picked;
	const own = !!choices?.ownSource && path === choices.ownSource;
	const ownerChose = OWNER_SOURCES.includes(choices?.source ?? "");
	async function save() {
		if (!path || saving) return;
		setSaving(true);
		setError(null);
		const r = await chooseCheckout(path);
		setSaving(false);
		if (r.ok) {
			onChosen(r.current);
			onClose();
		} else setError(r.error);
	}
	return /* @__PURE__ */ jsxs(Modal, {
		open,
		onClose,
		title: i18nT("pages.devFleetPage.checkout_set_label"),
		maxWidth: 560,
		footer: /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsx(Btn, {
			onClick: onClose,
			children: i18nT("pages.devFleetPage.cancel")
		}), /* @__PURE__ */ jsx(Btn, {
			primary: true,
			onClick: () => {
				save();
			},
			disabled: !path || saving || path === choices?.current && ownerChose,
			"aria-busy": saving,
			"data-testid": "checkout-save",
			children: i18nT("pages.devFleetPage.save")
		})] }),
		children: [
			readError ? /* @__PURE__ */ jsx(ErrorNotice, {
				title: i18nT("pages.devFleetPage.checkout_set_label"),
				message: readError,
				variant: "inline"
			}) : null,
			choices?.envOverride ? /* @__PURE__ */ jsx("p", {
				className: "dfl-note",
				role: "note",
				"data-testid": "checkout-env-override",
				children: i18nT("pages.devFleetPage.checkout_env_override")
			}) : null,
			choices ? /* @__PURE__ */ jsxs("fieldset", {
				className: "dfl-fs",
				"data-testid": "checkout-choices",
				children: [/* @__PURE__ */ jsx("legend", {
					className: "dfl-sr",
					children: i18nT("pages.devFleetPage.checkout_set_label")
				}), choices.checkouts.map((c) => /* @__PURE__ */ jsxs("label", {
					className: "dfl-opt",
					"data-testid": `checkout-choice-${c.kinds.join("-")}`,
					children: [
						/* @__PURE__ */ jsx("input", {
							type: "radio",
							name: `${uid}-checkout`,
							value: c.path,
							checked: !typed.trim() && picked === c.path,
							onChange: () => {
								setPicked(c.path);
								setTyped("");
								setError(null);
							}
						}),
						/* @__PURE__ */ jsx("span", {
							className: "dfl-path",
							title: c.path,
							children: c.path
						}),
						c.kinds.includes("own_source") ? /* @__PURE__ */ jsx("span", {
							className: "dfl-tag",
							"data-tone": "warn",
							"data-testid": "checkout-own-mark",
							children: i18nT("pages.devFleetPage.checkout_own_risk")
						}) : null
					]
				}, c.path))]
			}) : null,
			/* @__PURE__ */ jsxs("label", {
				style: {
					display: "block",
					marginTop: 10
				},
				children: [/* @__PURE__ */ jsx("span", {
					className: "dfl-fld",
					children: i18nT("pages.devFleetPage.checkout_path")
				}), /* @__PURE__ */ jsx("input", {
					className: "dfl-inp",
					value: typed,
					onChange: (e) => {
						setTyped(e.target.value);
						setError(null);
					},
					autoComplete: "off",
					spellCheck: false,
					"data-testid": "checkout-path"
				})]
			}),
			own && typed.trim() ? /* @__PURE__ */ jsx("p", {
				className: "dfl-note",
				role: "note",
				"data-testid": "checkout-own-risk",
				children: i18nT("pages.devFleetPage.checkout_own_risk")
			}) : null,
			error ? /* @__PURE__ */ jsx("div", {
				className: "dfl-note",
				role: "alert",
				"data-testid": "checkout-error",
				children: /* @__PURE__ */ jsx(ReasonText, { text: error })
			}) : null
		]
	});
}
/** One line saying what the gateway lacks, tied to the disabled action. */
function Unavailable({ id, text }) {
	return /* @__PURE__ */ jsx("p", {
		className: "dfl-note",
		id,
		role: "note",
		"data-testid": "fleet-needs-newer",
		children: text
	});
}
/** A size with its machine's vCPUs and memory where the lane row gives them (`shapes`): "light · 4 vCPU · 16 GB". */
function sizeLabel(size, shape) {
	return [
		size,
		shape?.vcpu ? i18nT("pages.devFleetPage.size_vcpu", { n: fmtNumber$1(shape.vcpu) }) : "",
		shape?.memoryGb ? i18nT("pages.devFleetPage.size_gb", { n: fmtNumber$1(shape.memoryGb) }) : ""
	].filter(Boolean).join(" · ");
}
/** A row of mutually exclusive choices, as native radio buttons. */
function Segmented({ legend, name, value, onChange, options, disabled }) {
	return /* @__PURE__ */ jsxs("fieldset", {
		className: "dfl-fs",
		disabled,
		children: [/* @__PURE__ */ jsx("legend", {
			className: "dfl-fld",
			children: legend
		}), /* @__PURE__ */ jsx("div", {
			className: "dfl-seg",
			children: options.map((o) => /* @__PURE__ */ jsxs("label", {
				title: o.title || void 0,
				children: [/* @__PURE__ */ jsx("input", {
					type: "radio",
					name,
					value: o.v,
					checked: value === o.v,
					onChange: () => onChange(o.v)
				}), /* @__PURE__ */ jsx("span", { children: o.label })]
			}, o.v))
		})]
	});
}
/** A labelled field; *tip* is an info icon on the label's own line, right after it. */
function Field({ label, tip, children }) {
	return /* @__PURE__ */ jsxs("label", {
		style: {
			display: "block",
			minWidth: 0
		},
		children: [/* @__PURE__ */ jsxs("span", {
			className: "dfl-fld",
			children: [label, tip ? /* @__PURE__ */ jsx("span", {
				className: "dfl-tip",
				children: tip
			}) : null]
		}), children]
	});
}
/** The profile the owner launched from last, kept in this app's own storage. */
var LAST_PROFILE_KEY = () => appStorageKey("last-profile");
function readLastProfile() {
	try {
		return window.localStorage.getItem(LAST_PROFILE_KEY()) || "";
	} catch {
		return "";
	}
}
function keepLastProfile(name) {
	try {
		window.localStorage.setItem(LAST_PROFILE_KEY(), name);
	} catch {}
}
/** What a missing route means, as the dialogs say it. */
var missingText = (m, what) => m === "not_approved" ? i18nT(what === "hosts" ? "pages.devFleetPage.hosts_not_approved" : "pages.devFleetPage.sign_in_not_approved") : i18nT(what === "hosts" ? "pages.devFleetPage.hosts_need_newer" : "pages.devFleetPage.sign_in_needs_newer");
/**
* One step from an AWS profile: pick it (preselected when there is one, or the last
* used) and press Add host. The select lists the registered profiles, then this
* computer's other ones marked new; a new one is registered by Add host itself,
* just before the launch. The region sits beside the select, from the profile. Size,
* name and lifetime wait in a closed Options section with the defaults chosen, and
* the sign-in is one line per choice that can work now.
*
* After the launch starts the dialog waits for its preflight (`awaitPreflight`, at most
* 30 s) with the new host kept off the rail. A preflight Kiro Crew refused with nothing
* made (a profile not allowed a read the launch needs) says why in one sentence under
* the profile select, and the host is removed at once: nothing reaches the rail.
*/
function AddHostDialog({ open, onClose, hosts, hostsError, onAdded, onLaunched, onProfileRegistered }) {
	const uid = useId();
	const ready = hosts?.available ? hosts : null;
	const providers = (ready?.providers ?? []).filter((p) => !p.attach);
	const attachLane = (ready?.providers ?? []).find((p) => p.attach);
	const [kind, setKind] = useState("new");
	const limits = ready?.limits ?? null;
	const canLaunch = !!ready?.capabilities.launch && !ready.unavailable && providers.length > 0;
	const canRegister = !!ready?.capabilities.registerProfile;
	const [launchedId, setLaunchedId] = useState("");
	const liveCount = limits ? Math.min(limits.live, railLiveCount(ready?.hosts ?? [], launchedId)) : 0;
	const atLimit = !!limits && limits.maxLive > 0 && liveCount >= limits.maxLive;
	const maxHours = limits?.lifetimeHours || 0;
	const [providerId, setProviderId] = useState("");
	const [profile, setProfile] = useState("");
	const [region, setRegion] = useState("");
	const [regionEdited, setRegionEdited] = useState(false);
	const [size, setSize] = useState("");
	const [label, setLabel] = useState("");
	const [hours, setHours] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState(null);
	const [registerError, setRegisterError] = useState(null);
	const [preflightError, setPreflightError] = useState(null);
	const mounted = useRef(true);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);
	const [signInChoice, setSignInChoice] = useState("");
	const [registered, setRegistered] = useState([]);
	const [local, setLocal] = useState(null);
	const [profilesError, setProfilesError] = useState(null);
	const [profilesRead, setProfilesRead] = useState(false);
	const [localRead, setLocalRead] = useState(false);
	const [machineName, setMachineName] = useState("");
	const [nameEdited, setNameEdited] = useState(false);
	const keyCapable = !!ready?.capabilities.apiKeySignIn;
	const chosenProvider = providers.find((p) => p.id === providerId);
	const need = chosenProvider?.profile ?? { kind: "aws_profile" };
	const wantsProfiles = canLaunch && providers.some((p) => p.profile.kind === "aws_profile");
	useEffect(() => {
		if (!open || !wantsProfiles) return;
		let live = true;
		setProfilesError(null);
		fetchRegisteredProfiles().then((p) => {
			if (live) {
				setRegistered(p);
				setProfilesRead(true);
			}
		}).catch((e) => {
			if (live) {
				setProfilesError(errText$1(e));
				setProfilesRead(true);
			}
		});
		if (canRegister) fetchProfileChoices().then((c) => {
			if (live) {
				setLocal(c.unregistered);
				setLocalRead(true);
			}
		}).catch(() => {
			if (live) {
				setLocal(null);
				setLocalRead(true);
			}
		});
		return () => {
			live = false;
		};
	}, [
		open,
		wantsProfiles,
		canRegister
	]);
	const known = new Set(registered.map((p) => p.name));
	const entries = [...registered.map((p) => ({
		name: p.name,
		region: p.region,
		isNew: false,
		isDefault: p.isDefault
	})), ...canRegister ? (local ?? []).filter((n) => !known.has(n)).map((n) => ({
		name: n,
		region: "",
		isNew: true,
		isDefault: false
	})) : []];
	const chosen = entries.find((p) => p.name === profile);
	const firstProvider = providers[0]?.id ?? "";
	const last = readLastProfile();
	const firstProfile = entries.length === 1 ? entries[0].name : (entries.find((p) => p.name === last) ?? entries.find((p) => p.isDefault) ?? entries[0])?.name ?? "";
	const laneSizes = chosenProvider?.sizes ?? limits?.sizes ?? [];
	const firstSize = chosenProvider?.defaultSize || laneSizes[0] || "";
	useEffect(() => {
		if (!providerId && firstProvider) setProviderId(firstProvider);
	}, [providerId, firstProvider]);
	useEffect(() => {
		if (!profile && firstProfile) setProfile(firstProfile);
	}, [profile, firstProfile]);
	useEffect(() => {
		if (!regionEdited) setRegion(chosen?.region ?? "");
	}, [
		chosen?.name,
		chosen?.region,
		regionEdited
	]);
	useEffect(() => {
		if (firstSize) setSize(firstSize);
	}, [providerId, firstSize]);
	useEffect(() => {
		if (!hours && maxHours) setHours(String(maxHours));
	}, [hours, maxHours]);
	useEffect(() => {
		if (open) {
			setError(null);
			setRegisterError(null);
			setPreflightError(null);
		}
	}, [open]);
	const offerKey = keyCapable && !!chosenProvider?.apiKeySignIn && !!limits?.hasSavedKey;
	const signInMode = signInChoice === "api_key" && !offerKey ? "skip" : signInChoice || (offerKey ? "api_key" : "skip");
	const byName = need.kind === "name";
	const nameOk = byName && nameFits(need, machineName.trim());
	useEffect(() => {
		if (byName && !nameEdited) setMachineName(suggestName(need));
	}, [
		providerId,
		byName,
		nameEdited
	]);
	const profileOk = byName ? nameOk : !!chosen;
	const ttl = Number(hours);
	const ttlOk = Number.isFinite(ttl) && ttl > 0 && (!maxHours || ttl <= maxHours);
	const canSubmit = canLaunch && !atLimit && !submitting && !!providerId && !!size && profileOk && ttlOk;
	async function submit(e) {
		e?.preventDefault();
		if (!canSubmit) return;
		setSubmitting(true);
		setError(null);
		setRegisterError(null);
		setPreflightError(null);
		try {
			if (!byName && chosen?.isNew) {
				try {
					await registerProfile(chosen.name, region.trim(), i18nT("pages.devFleetPage.register_profile_failed"));
				} catch (err) {
					setRegisterError(errText$1(err));
					return;
				}
				setRegistered((r) => [...r, {
					name: chosen.name,
					region: region.trim(),
					isDefault: false
				}]);
				onProfileRegistered(chosen.name);
			}
			const hostId = await launchHost({
				provider_id: providerId,
				profile: byName ? machineName.trim() : profile,
				region: region.trim(),
				size_key: size,
				label: label.trim(),
				ttl_hours: ttl,
				...keyCapable || signInMode === "device_code" ? { sign_in: signInMode } : {}
			}, i18nT("pages.devFleetPage.add_host_failed"));
			if (!byName) keepLastProfile(profile);
			if (hostId) {
				setLaunchedId(hostId);
				onLaunched?.(hostId);
				const refused = await awaitPreflight(hostId);
				if (refused && mounted.current) {
					setPreflightError(reasonSummary(refused) || i18nT("pages.devFleetPage.add_host_failed"));
					await removeHost(hostId, "").catch(() => void 0);
					return;
				}
			}
			onAdded(hostId);
			onClose();
		} catch (err) {
			setError(errText$1(err));
		} finally {
			setSubmitting(false);
		}
	}
	const noteId = `${uid}-note`;
	const why = !hosts ? null : !hosts.available ? missingText(hosts.missing, "hosts") : hosts.unavailable?.error ?? (!providers.length ? i18nT("pages.devFleetPage.hosts_need_newer") : null);
	const disabled = !canLaunch || submitting;
	const noProfiles = !byName && profilesRead && !profilesError && !entries.length && (!canRegister || localRead) ? i18nT(!canRegister ? "pages.devFleetPage.no_aws_profiles" : local === null ? "pages.devFleetPage.profiles_cannot_list" : "pages.devFleetPage.no_aws_profiles_anywhere") : null;
	const billing = chosenProvider?.billing;
	const summary = [
		billing ? billing.length ? i18nT("pages.devFleetPage.billed_for", { what: billing.map((b) => b.replace(/_/g, " ")).join(", ") }) : "" : chosenProvider?.bills !== false ? i18nT("pages.devFleetPage.add_host_billed") : "",
		limits ? i18nT("pages.devFleetPage.host_count_of_max", {
			live: fmtNumber$1(liveCount),
			max: fmtNumber$1(limits.maxLive)
		}) : "",
		limits?.lifetimeHours ? i18nT("pages.devFleetPage.removed_after_h", { hours: fmtNumber$1(limits.lifetimeHours) }) : ""
	].filter(Boolean).join(" · ");
	const optionValues = [
		size,
		ttlOk ? i18nT("pages.devFleetPage.hours_short", { n: fmtNumber$1(ttl) }) : "",
		label.trim()
	].filter(Boolean).join(" · ");
	const kindSwitch = attachLane ? /* @__PURE__ */ jsx(Segmented, {
		legend: i18nT("pages.devFleetPage.host_kind"),
		name: `${uid}-kind`,
		value: kind,
		onChange: setKind,
		options: [{
			v: "new",
			label: i18nT("pages.devFleetPage.new_machine")
		}, {
			v: "existing",
			label: i18nT("pages.devFleetPage.existing_machine")
		}]
	}) : null;
	if (attachLane && kind === "existing") {
		const attachedNow = (ready?.hosts ?? []).filter((h) => h.attached && !h.removing).length;
		const max = limits?.maxAttached ?? 0;
		return /* @__PURE__ */ jsx(AttachHostDialog, {
			open,
			onClose,
			kindSwitch,
			limitLine: max ? i18nT("pages.devFleetPage.host_count_of_max", {
				live: fmtNumber$1(Math.max(attachedNow, limits?.attached ?? 0)),
				max: fmtNumber$1(max)
			}) : "",
			atLimit: !!max && Math.max(attachedNow, limits?.attached ?? 0) >= max,
			onAttached: (id, canRunPods) => onAdded(id, { canRunPods }),
			notice: attachLane.notice,
			noticeId: attachLane.noticeId
		});
	}
	return /* @__PURE__ */ jsxs(Modal, {
		open,
		onClose,
		title: i18nT("pages.devFleetPage.add_host"),
		maxWidth: 500,
		footer: /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsx(Btn, {
			onClick: onClose,
			children: i18nT("pages.devFleetPage.cancel")
		}), /* @__PURE__ */ jsx(Btn, {
			primary: true,
			onClick: () => {
				submit();
			},
			disabled: !canSubmit,
			"aria-busy": submitting,
			"aria-describedby": why ? noteId : void 0,
			children: i18nT("pages.devFleetPage.add_host")
		})] }),
		children: [
			canLaunch ? /* @__PURE__ */ jsx("p", {
				className: "text-sm text-muted",
				style: { margin: "0 0 10px" },
				"data-testid": "fleet-host-limits",
				children: summary
			}) : null,
			/* @__PURE__ */ jsxs("form", {
				onSubmit: submit,
				noValidate: true,
				children: [
					kindSwitch,
					providers.length > 1 ? /* @__PURE__ */ jsx(Segmented, {
						legend: i18nT("pages.devFleetPage.provider"),
						name: `${uid}-provider`,
						value: providerId,
						onChange: setProviderId,
						options: providers.map((p) => ({
							v: p.id,
							label: p.shortLabel || p.label
						})),
						disabled
					}) : null,
					canLaunch ? /* @__PURE__ */ jsxs("fieldset", {
						className: "dfl-fs",
						disabled: submitting,
						children: [
							/* @__PURE__ */ jsx("legend", {
								className: "dfl-sr",
								children: chosenProvider?.label
							}),
							byName ? /* @__PURE__ */ jsx(Field, {
								label: i18nT("pages.devFleetPage.machine_name"),
								tip: need.maxChars === 0 ? null : /* @__PURE__ */ jsx("span", {
									"data-testid": "fleet-host-name-rule",
									children: /* @__PURE__ */ jsx(InfoTip, {
										label: i18nT("pages.devFleetPage.machine_name"),
										text: i18nT("pages.devFleetPage.machine_name_rule", {
											prefix: need.prefix,
											max: need.maxChars === null ? "—" : fmtNumber$1(need.maxChars)
										})
									})
								}),
								children: /* @__PURE__ */ jsx("span", {
									className: "dfl-prow",
									children: /* @__PURE__ */ jsxs("span", {
										className: "dfl-prefixed",
										"data-testid": "fleet-host-machine-name",
										children: [need.prefix ? /* @__PURE__ */ jsx("span", {
											className: "dfl-prefix",
											"aria-hidden": true,
											children: need.prefix
										}) : null, /* @__PURE__ */ jsx("input", {
											className: "dfl-inp",
											value: machineName,
											onChange: (e) => {
												setMachineName(e.target.value);
												setNameEdited(true);
											},
											maxLength: need.maxChars ?? void 0,
											disabled: need.maxChars === 0,
											autoComplete: "off",
											spellCheck: false,
											required: true,
											"aria-invalid": !!machineName.trim() && !nameOk,
											"aria-label": need.prefix ? i18nT("pages.devFleetPage.machine_name_after", { prefix: need.prefix }) : void 0
										})]
									})
								})
							}) : /* @__PURE__ */ jsxs("div", { children: [/* @__PURE__ */ jsx("span", {
								className: "dfl-fld",
								id: `${uid}-profile`,
								children: i18nT("pages.devFleetPage.aws_profile")
							}), /* @__PURE__ */ jsxs("span", {
								className: "dfl-prow",
								children: [
									/* @__PURE__ */ jsxs("select", {
										className: "dfl-inp",
										value: chosen ? profile : "",
										onChange: (e) => {
											setProfile(e.target.value);
											setRegisterError(null);
											setPreflightError(null);
										},
										required: true,
										"aria-labelledby": `${uid}-profile`,
										disabled: !entries.length,
										children: [!chosen ? /* @__PURE__ */ jsx("option", {
											value: "",
											disabled: true,
											children: "…"
										}) : null, entries.map((p) => /* @__PURE__ */ jsx("option", {
											value: p.name,
											children: p.isNew ? `${p.name} (${i18nT("pages.devFleetPage.profile_new")})` : p.name
										}, p.name))]
									}),
									chosen?.isNew ? /* @__PURE__ */ jsx("span", {
										className: "dfl-tag",
										"data-tone": "ok",
										"data-testid": "fleet-profile-new",
										children: i18nT("pages.devFleetPage.profile_new")
									}) : null,
									/* @__PURE__ */ jsx("input", {
										className: "dfl-inp dfl-inp-sm",
										value: region,
										onChange: (e) => {
											setRegion(e.target.value);
											setRegionEdited(true);
										},
										placeholder: i18nT("pages.devFleetPage.region_placeholder"),
										"aria-label": i18nT("pages.devFleetPage.region"),
										title: i18nT("pages.devFleetPage.region"),
										autoComplete: "off",
										spellCheck: false
									})
								]
							})] }),
							byName && need.maxChars === 0 ? /* @__PURE__ */ jsx("p", {
								className: "dfl-statusline",
								"data-testid": "fleet-host-name-rule",
								children: /* @__PURE__ */ jsx("span", {
									className: "dfl-tag",
									"data-tone": "danger",
									children: i18nT("pages.devFleetPage.machine_name_none_fits")
								})
							}) : null,
							preflightError ? /* @__PURE__ */ jsx("p", {
								className: "dfl-note",
								role: "alert",
								"data-testid": "add-host-preflight",
								children: preflightError
							}) : null,
							!byName && registerError ? /* @__PURE__ */ jsx("div", {
								className: "dfl-note",
								role: "alert",
								"data-testid": "register-profile-error",
								children: /* @__PURE__ */ jsx(ReasonText, {
									text: registerError,
									testId: "register-profile-error-reason"
								})
							}) : null,
							!byName && profilesError ? /* @__PURE__ */ jsx("div", {
								style: { marginTop: 10 },
								children: /* @__PURE__ */ jsx(ErrorNotice, {
									title: i18nT("pages.devFleetPage.profiles_unavailable"),
									message: profilesError,
									variant: "inline"
								})
							}) : null,
							noProfiles ? /* @__PURE__ */ jsx("p", {
								className: "dfl-note",
								role: "note",
								"data-testid": "fleet-no-profiles",
								children: noProfiles
							}) : null,
							/* @__PURE__ */ jsxs("fieldset", {
								className: "dfl-fs",
								style: { marginTop: 12 },
								"data-testid": "fleet-host-sign-in",
								children: [
									/* @__PURE__ */ jsx("legend", {
										className: "dfl-fld",
										children: i18nT("pages.devFleetPage.host_sign_in_legend")
									}),
									offerKey ? /* @__PURE__ */ jsxs("label", {
										className: "dfl-opt",
										"data-testid": "fleet-host-sign-in-key",
										children: [
											/* @__PURE__ */ jsx("input", {
												type: "radio",
												name: `${uid}-signin`,
												value: "api_key",
												checked: signInMode === "api_key",
												onChange: () => setSignInChoice("api_key"),
												"aria-label": i18nT("pages.devFleetPage.host_sign_in_with_key")
											}),
											/* @__PURE__ */ jsx("span", { children: i18nT("pages.devFleetPage.host_sign_in_with_key") }),
											limits?.hasSavedPodKey != null ? /* @__PURE__ */ jsx("span", {
												className: "dfl-tag",
												"data-tone": limits.hasSavedPodKey ? "ok" : void 0,
												"data-testid": "fleet-host-pod-key",
												children: i18nT(limits.hasSavedPodKey ? "pages.devFleetPage.host_pods_signed_in_too" : "pages.devFleetPage.host_pods_not_signed_in")
											}) : null
										]
									}) : null,
									/* @__PURE__ */ jsxs("label", {
										className: "dfl-opt",
										"data-testid": "fleet-host-sign-in-code",
										children: [/* @__PURE__ */ jsx("input", {
											type: "radio",
											name: `${uid}-signin`,
											value: "device_code",
											checked: signInMode === "device_code",
											onChange: () => setSignInChoice("device_code"),
											"aria-label": i18nT("pages.devFleetPage.host_sign_in_with_code")
										}), /* @__PURE__ */ jsx("span", { children: i18nT("pages.devFleetPage.host_sign_in_with_code") })]
									}),
									/* @__PURE__ */ jsxs("label", {
										className: "dfl-opt",
										"data-testid": "fleet-host-sign-in-skip",
										children: [/* @__PURE__ */ jsx("input", {
											type: "radio",
											name: `${uid}-signin`,
											value: "skip",
											checked: signInMode === "skip",
											onChange: () => setSignInChoice("skip"),
											"aria-label": i18nT("pages.devFleetPage.host_sign_in_skip")
										}), /* @__PURE__ */ jsx("span", { children: i18nT("pages.devFleetPage.host_sign_in_skip") })]
									})
								]
							}),
							/* @__PURE__ */ jsxs("details", {
								className: "dfl-options",
								"data-testid": "fleet-host-options",
								children: [
									/* @__PURE__ */ jsxs("summary", { children: [/* @__PURE__ */ jsx("span", { children: i18nT("pages.devFleetPage.host_options") }), /* @__PURE__ */ jsx("span", {
										className: "dfl-options-sum",
										"data-testid": "fleet-host-options-values",
										children: optionValues
									})] }),
									laneSizes.length ? /* @__PURE__ */ jsx(Segmented, {
										legend: i18nT("pages.devFleetPage.size"),
										name: `${uid}-size`,
										value: size,
										onChange: setSize,
										options: laneSizes.map((v) => ({
											v,
											label: sizeLabel(v, chosenProvider?.shapes?.[v]),
											title: chosenProvider?.shapes?.[v]?.machine
										}))
									}) : null,
									/* @__PURE__ */ jsxs("div", {
										className: "dfl-grid2",
										children: [/* @__PURE__ */ jsx(Field, {
											label: i18nT("pages.devFleetPage.host_label"),
											children: /* @__PURE__ */ jsx("input", {
												className: "dfl-inp",
												value: label,
												maxLength: 80,
												onChange: (e) => setLabel(e.target.value),
												autoComplete: "off",
												spellCheck: false
											})
										}), /* @__PURE__ */ jsx(Field, {
											label: i18nT("pages.devFleetPage.lifetime_hours"),
											children: /* @__PURE__ */ jsx("input", {
												className: "dfl-inp",
												type: "number",
												min: 1,
												max: maxHours || void 0,
												step: 1,
												value: hours,
												onChange: (e) => setHours(e.target.value),
												"aria-invalid": !ttlOk
											})
										})]
									})
								]
							})
						]
					}) : null
				]
			}),
			atLimit && canLaunch ? /* @__PURE__ */ jsx("p", {
				className: "dfl-note",
				role: "note",
				"data-testid": "fleet-host-limit-reached",
				children: i18nT("pages.devFleetPage.host_limit_reached")
			}) : null,
			why && !hostsError ? /* @__PURE__ */ jsx(Unavailable, {
				id: noteId,
				text: why
			}) : null,
			hostsError ? /* @__PURE__ */ jsx("div", {
				style: { marginTop: 12 },
				children: /* @__PURE__ */ jsx(ErrorNotice, {
					title: i18nT("pages.devFleetPage.hosts_unavailable"),
					message: hostsError,
					variant: "inline"
				})
			}) : null,
			error ? /* @__PURE__ */ jsx("div", {
				style: { marginTop: 12 },
				children: /* @__PURE__ */ jsx(ErrorNotice, {
					message: error,
					variant: "inline",
					testId: "add-host-error"
				})
			}) : null
		]
	});
}
var REASON_TEXT = {
	locked: () => i18nT("pages.devFleetPage.sign_in_reason_locked"),
	host_not_signed_in: () => i18nT("pages.devFleetPage.sign_in_reason_not_signed_in"),
	no_lend_grant: () => i18nT("pages.devFleetPage.sign_in_reason_no_lend"),
	not_allowed: () => i18nT("pages.devFleetPage.sign_in_reason_not_allowed"),
	unknown: () => i18nT("pages.devFleetPage.sign_in_reason_unknown")
};
/** A choice that saving cannot fix: Save stays off while it is chosen. */
var BLOCKING = [
	"locked",
	"host_not_signed_in",
	"no_lend_grant",
	"needs_newer",
	"unknown"
];
/** One true line on whether a choice will sign a pod in, and the one thing to do when not. */
function ModeStatusLine({ signIn, mode, id, onRecheck }) {
	const s = signInModeStatus(signIn, mode);
	let text;
	let action = null;
	if (mode === "api_key") text = i18nT(s.usable ? "pages.devFleetPage.sign_in_key_works" : "pages.devFleetPage.sign_in_key_missing");
	else if (mode === "host") text = i18nT("pages.devFleetPage.sign_in_host_needs");
	else if (s.usable) text = i18nT("pages.devFleetPage.sign_in_host_works");
	else {
		text = (REASON_TEXT[s.reason] ?? REASON_TEXT.unknown)();
		if (s.reason === "host_not_signed_in" && onRecheck) action = /* @__PURE__ */ jsx("button", {
			type: "button",
			className: "dfl-legacy",
			onClick: onRecheck,
			"data-testid": "fleet-sign-in-recheck",
			children: i18nT("pages.devFleetPage.sign_in_recheck")
		});
		else if (s.reason === "no_lend_grant") action = /* @__PURE__ */ jsx("a", {
			href: appDetailPath(),
			"data-testid": "fleet-sign-in-apps",
			children: i18nT("pages.devFleetPage.sign_in_open_apps")
		});
	}
	return /* @__PURE__ */ jsxs("span", {
		className: "dfl-opt-sub",
		id,
		"data-testid": `fleet-sign-in-status-${mode}`,
		"data-usable": s.usable === null ? "unknown" : String(s.usable),
		children: [/* @__PURE__ */ jsx("span", {
			className: "dfl-tag",
			"data-tone": s.usable === true ? "ok" : s.usable === false ? "warn" : void 0,
			children: text
		}), action ? /* @__PURE__ */ jsxs(Fragment, { children: [" ", action] }) : null]
	});
}
function PodSignInDialog({ open, onClose, signIn, signInError, onSaved, onRecheck }) {
	const uid = useId();
	const available = !!signIn?.available;
	const savedMode = signIn?.available ? signIn.mode : null;
	const hasKey = !!(signIn?.available && signIn.hasKey);
	const reports = offersHostLogin(signIn);
	const choices = reports ? ["host_login", "api_key"] : ["host", "api_key"];
	const first = savedMode && choices.includes(savedMode) ? savedMode : null;
	const [mode, setMode] = useState(first);
	const [key, setKey] = useState("");
	const [replacing, setReplacing] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState(null);
	useEffect(() => {
		if (!open) return;
		setMode(first);
		setKey("");
		setReplacing(false);
		setError(null);
	}, [open, first]);
	const typingKey = mode === "api_key" && (!hasKey || replacing);
	const changed = mode !== null && (mode !== savedMode || mode === "api_key" && !!key.trim());
	const blocked = mode === "host_login" && BLOCKING.includes(signInModeStatus(signIn, "host_login").reason);
	const canSave = available && !submitting && changed && !blocked && !(typingKey && !key.trim());
	async function run(action, what) {
		setSubmitting(true);
		setError(null);
		try {
			await action();
			setKey("");
			onSaved(what);
			onClose();
		} catch (err) {
			setError(errText$1(err));
		} finally {
			setSubmitting(false);
		}
	}
	function save(e) {
		e?.preventDefault();
		if (!canSave || !mode) return;
		const typed = mode === "api_key" ? key.trim() : "";
		run(() => saveSignIn(mode, typed || null, i18nT("pages.devFleetPage.sign_in_failed")), "saved");
	}
	const label = (m) => i18nT(m === "api_key" ? "pages.devFleetPage.sign_in_api_key" : m === "host_login" ? "pages.devFleetPage.sign_in_host_login" : "pages.devFleetPage.sign_in_host");
	const noteId = `${uid}-note`;
	const why = signIn && !signIn.available ? missingText(signIn.missing, "sign_in") : null;
	const oldHost = reports && savedMode === "host";
	const preview = signIn?.available && signIn.facts?.lendPreview === true;
	return /* @__PURE__ */ jsxs(Modal, {
		open,
		onClose,
		title: i18nT("pages.devFleetPage.pod_sign_in"),
		maxWidth: 480,
		footer: /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsx(Btn, {
			onClick: onClose,
			children: i18nT("pages.devFleetPage.cancel")
		}), /* @__PURE__ */ jsx(Btn, {
			primary: true,
			onClick: () => save(),
			disabled: !canSave,
			"aria-busy": submitting,
			"aria-describedby": why ? noteId : void 0,
			children: i18nT("pages.devFleetPage.save")
		})] }),
		children: [
			/* @__PURE__ */ jsx("p", {
				className: "text-sm text-muted",
				style: { margin: "0 0 12px" },
				children: i18nT("pages.devFleetPage.sign_in_help")
			}),
			oldHost ? /* @__PURE__ */ jsx("p", {
				className: "dfl-note",
				role: "note",
				"data-testid": "fleet-sign-in-not-set-up",
				style: {
					marginTop: 0,
					marginBottom: 12
				},
				children: i18nT(preview ? "pages.devFleetPage.sign_in_old_host_on" : "pages.devFleetPage.sign_in_old_host_off")
			}) : null,
			/* @__PURE__ */ jsxs("form", {
				onSubmit: save,
				noValidate: true,
				children: [
					/* @__PURE__ */ jsxs("fieldset", {
						className: "dfl-fs",
						disabled: submitting,
						children: [/* @__PURE__ */ jsx("legend", {
							className: "dfl-sr",
							children: i18nT("pages.devFleetPage.pod_sign_in")
						}), choices.map((m) => /* @__PURE__ */ jsxs("label", {
							className: "dfl-opt",
							"data-testid": `fleet-sign-in-mode-${m}`,
							children: [/* @__PURE__ */ jsx("input", {
								type: "radio",
								name: `${uid}-mode`,
								value: m,
								checked: mode === m,
								onChange: () => setMode(m),
								"aria-label": label(m),
								"aria-describedby": `${uid}-st-${m}`
							}), /* @__PURE__ */ jsxs("span", { children: [
								label(m),
								savedMode === m ? ` \u00b7 ${i18nT("pages.devFleetPage.sign_in_in_effect")}` : "",
								/* @__PURE__ */ jsx(ModeStatusLine, {
									signIn,
									mode: m,
									id: `${uid}-st-${m}`,
									onRecheck
								})
							] })]
						}, m))]
					}),
					mode === "api_key" && hasKey && !replacing ? /* @__PURE__ */ jsxs("div", {
						className: "dfl-keyrow",
						"data-testid": "fleet-api-key-saved",
						children: [
							/* @__PURE__ */ jsx("span", {
								style: { marginRight: "auto" },
								children: i18nT("pages.devFleetPage.api_key_saved")
							}),
							/* @__PURE__ */ jsx(Btn, {
								type: "button",
								onClick: () => setReplacing(true),
								disabled: submitting,
								children: i18nT("pages.devFleetPage.replace_key")
							}),
							/* @__PURE__ */ jsx(Btn, {
								type: "button",
								danger: true,
								onClick: () => {
									run(() => removeSignInKey(i18nT("pages.devFleetPage.sign_in_failed")), "key_removed");
								},
								disabled: submitting,
								children: i18nT("pages.devFleetPage.remove_key")
							})
						]
					}) : null,
					typingKey ? /* @__PURE__ */ jsx(Field, {
						label: i18nT("pages.devFleetPage.api_key"),
						children: /* @__PURE__ */ jsx("input", {
							className: "dfl-inp",
							type: "password",
							value: key,
							onChange: (e) => setKey(e.target.value),
							autoComplete: "off",
							spellCheck: false,
							disabled: !available || submitting,
							required: true
						})
					}) : null
				]
			}),
			why && !signInError ? /* @__PURE__ */ jsx(Unavailable, {
				id: noteId,
				text: why
			}) : null,
			signInError ? /* @__PURE__ */ jsx("div", {
				style: { marginTop: 12 },
				children: /* @__PURE__ */ jsx(ErrorNotice, {
					title: i18nT("pages.devFleetPage.sign_in_unavailable"),
					message: signInError,
					variant: "inline"
				})
			}) : null,
			error ? /* @__PURE__ */ jsx("div", {
				style: { marginTop: 12 },
				children: /* @__PURE__ */ jsx(ErrorNotice, {
					message: error,
					variant: "inline",
					testId: "sign-in-error"
				})
			}) : null
		]
	});
}
// src/devFleetSources.ts
/**
* The client seam for "New pod from a source": the only place that knows its
* routes and shapes. Every route is the GATEWAY's own (`gateway_source_routes.py`),
* the owner's alone:
*
*   GET  /api/apps/dev-fleet/source-list      -> SourceList
*   GET  /api/apps/dev-fleet/source-list?pr=  -> { ok, pr: PrRow | null }, one the list does not hold
*   POST /api/apps/dev-fleet/source-pod       <- { source, host?, stop_after?, confirm_fork?, confirm_head?, confirm_reset? }, -> { ok, job }
*     (a fork's pull request starts only with its number and the head commit the confirm named)
*   GET  /api/apps/dev-fleet/source-pod?id=   -> { ok, job }
*   GET  /api/apps/dev-fleet/source-moved     -> { ok, moved: [{ name, source, at, now }] }
*
* A source is spelled as the `pod_source_up` tool spells it: `main`, `nightly`,
* `insider`, `stable`, `lts`, `<kind>:<version>`, `branch:<name>`, `pr:<n>`,
* `commit:<oid>` or `channel:<id>[:<version>]`.
*/
var STOP_AFTER = [
	"worktree",
	"build",
	"start"
];
var isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var str = (v) => typeof v === "string" ? v : "";
/** A full commit id, or `''`: a fork's confirm names the whole commit it starts. */
var oid = (v) => typeof v === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v) ? v : "";
var arr = (v) => Array.isArray(v) ? v : [];
var versions = (v) => arr(v).flatMap((r) => isObj(r) && str(r.version) ? [{
	version: str(r.version),
	commit: str(r.commit)
}] : []);
var prRows = (v) => arr(v).flatMap((p) => isObj(p) && typeof p.number === "number" ? [{
	number: p.number,
	title: str(p.title),
	author: str(p.author),
	head: str(p.head),
	commit: oid(p.commit),
	fork: p.fork !== false
}] : []);
function parseSourceList(b) {
	const o = isObj(b) ? b : {};
	const main = isObj(o.main) ? o.main : {};
	const night = isObj(o.nightly) ? o.nightly : {};
	const older = isObj(o.older) ? o.older : {};
	const existing = {};
	if (isObj(o.existing)) {
		for (const [k, v] of Object.entries(o.existing)) if (typeof v === "string") existing[k] = v;
	}
	return {
		remote: str(o.remote),
		note: str(o.note),
		main: {
			name: str(main.name) || "main",
			commit: str(main.commit)
		},
		nightly: {
			available: night.available === true,
			label: str(night.label),
			commit: str(night.commit),
			built: str(night.built),
			note: str(night.note)
		},
		insider: versions(o.insider),
		insiderNewest: str(o.insider_newest),
		stable: versions(o.stable),
		stableNewest: str(o.stable_newest),
		lts: versions(o.lts),
		older: {
			stable: typeof older.stable === "number" ? older.stable : 0,
			insider: typeof older.insider === "number" ? older.insider : 0
		},
		branches: arr(o.branches).flatMap((r) => isObj(r) && str(r.name) ? [{
			name: str(r.name),
			commit: str(r.commit)
		}] : []),
		prs: Array.isArray(o.prs) ? prRows(o.prs) : null,
		channels: arr(o.channels).flatMap((c) => isObj(c) && str(c.id) ? [{
			id: str(c.id),
			label: str(c.label) || str(c.id),
			remote: str(c.remote),
			versions: arr(c.versions).filter((v) => typeof v === "string"),
			error: str(c.error),
			ownerOnly: c.owner_only === true,
			pinned: c.pinned === true
		}] : []),
		channelProblems: arr(o.channel_problems).filter((v) => typeof v === "string"),
		existing
	};
}
function parseJob(b) {
	if (!isObj(b) || !str(b.id)) return null;
	return {
		id: str(b.id),
		source: str(b.source),
		host: str(b.host) || "local",
		stopAfter: str(b.stop_after),
		status: str(b.status),
		steps: arr(b.steps).flatMap((s) => isObj(s) && str(s.key) ? [{
			key: str(s.key),
			state: str(s.state)
		}] : []),
		name: str(b.name),
		label: str(b.label),
		commit: str(b.commit),
		updated: b.updated === true,
		code: str(b.code),
		error: str(b.error),
		detail: str(b.detail),
		port: typeof b.port === "number" ? b.port : null
	};
}
async function fetchSources() {
	const b = await getGateway("/source-list");
	if (!isObj(b) || b.ok !== true) throw new Error(str(b?.error) || "source list failed");
	return parseSourceList(b);
}
/** One pull request the list does not hold, or null when the GitHub CLI cannot read it. */
async function fetchPr(number) {
	return prRows([(await getGateway(`/source-list?pr=${encodeURIComponent(number)}`))?.pr])[0] ?? null;
}
/** Start a source chain; the gateway answers at once with the job to poll. */
async function startSource(req, fallback) {
	const b = await postGateway("/source-pod", req);
	const j = b?.ok ? parseJob(b.job) : null;
	if (!j) throw new Error(b?.error || fallback);
	return j;
}
async function fetchSourceJob(id) {
	const b = await getGateway(`/source-pod?id=${encodeURIComponent(id)}`);
	const j = b?.ok ? parseJob(b.job) : null;
	if (!j) throw new Error(b?.error || "source job unreadable");
	return j;
}
async function fetchMoved() {
	return arr((await getGateway("/source-moved"))?.moved).flatMap((m) => isObj(m) && str(m.name) && str(m.source) ? [{
		name: str(m.name),
		source: str(m.source),
		at: str(m.at),
		now: str(m.now)
	}] : []);
}
/** What a typed text reads as, the way the gateway reads it: a bare number is a PR. */
function typedSpelling(text) {
	const t = text.trim();
	if (/^#?[1-9][0-9]{0,8}$/.test(t)) return `pr:${t.replace(/^#/, "")}`;
	return t;
}
// src/useSourceJob.ts
/**
* The source picker's poll of one source job (`GET source-pod?id=`), kept out of the
* page's owner modules, which export no hook (`tests/DevFleetPage.owners.test.tsx`).
*/
var POLL_MS = 1500;
/** Failed reads of a source job in a row before its state is shown as unknown. */
var JOB_MISSES = 8;
/**
* Poll one source job until it ends; `onEnd` runs once when it does. A failed read is
* tried again on the next tick, and a parent that redraws (a new `onEnd` each render)
* neither restarts the wait nor stops the poll: `onEnd` is read through a ref.
*/
function useSourceJob(first, onEnd) {
	const [job, setJob] = useState(first);
	const [misses, setMisses] = useState(0);
	const ended = useRef(false);
	const endRef = useRef(onEnd);
	endRef.current = onEnd;
	useEffect(() => {
		setJob(first);
		setMisses(0);
		ended.current = false;
	}, [first]);
	const id = job?.id ?? "";
	const running = job?.status === "running";
	useEffect(() => {
		if (!job || running || ended.current) return;
		ended.current = true;
		endRef.current(job);
	}, [job, running]);
	useEffect(() => {
		if (!id || !running) return;
		let live = true;
		const t = setTimeout(() => {
			fetchSourceJob(id).then((j) => {
				if (live) {
					setJob(j);
					setMisses(0);
				}
			}).catch((e) => {
				if (!live) return;
				if (e instanceof DevFleetApiError && e.status === 404 || misses + 1 >= JOB_MISSES) {
					setJob((j) => j ? {
						...j,
						status: "failed",
						code: "state_unknown",
						error: i18nT("pages.devFleetPage.pod_state_unknown")
					} : j);
					return;
				}
				setMisses((n) => n + 1);
			});
		}, POLL_MS);
		return () => {
			live = false;
			clearTimeout(t);
		};
	}, [
		id,
		running,
		job,
		misses
	]);
	return job;
}
// src/DevFleetPageSources.tsx
/**
* "New pod from a source": one picker for every channel, version, branch and
* pull request, and the one progress display of the chain that follows (source,
* worktree, build, pod on the host chosen in the rail). The gateway does each step
* (`devFleetSources.ts`); this dialog only chooses and shows.
*
* Insider and stable list the current and the previous release line; an older
* version is started by typing it (`stable:0.9.0`). A pull request from another
* repository is marked, and Start waits for a confirm that names its author. One the
* list does not hold is read by its number first, so it is confirmed the same way. A
* source that already has a worktree is offered as "Update and rebuild": the
* gateway moves it fast-forward only and refuses, with the reason, when it has
* local changes or its own commits. A Windows pod cannot restart, so updating one
* that runs stops at a button that says it deletes the pod's data.
*
* The strip of moved sources (`MovedSourcesStrip`) names each worktree whose
* source moved on the remote since, with "Pull and rebuild".
*/
var errText = (e) => e instanceof Error ? e.message : String(e);
/** Versions of a configured channel listed before the reader types one. */
var CHANNEL_ROWS = 10;
/** Branches and pull requests listed before the reader narrows them. */
var LIST_ROWS = 60;
var GROUP = {
	channels: () => i18nT("pages.devFleetPage.source_group_channels"),
	insider: () => i18nT("pages.devFleetPage.source_group_insider"),
	stable: () => i18nT("pages.devFleetPage.source_group_stable"),
	lts: () => i18nT("pages.devFleetPage.source_group_lts"),
	configured: () => i18nT("pages.devFleetPage.source_group_configured"),
	prs: () => i18nT("pages.devFleetPage.source_group_prs"),
	branches: () => i18nT("pages.devFleetPage.source_group_branches")
};
var STEP_LABEL = {
	resolve: () => i18nT("pages.devFleetPage.source_step_resolve"),
	fetch: () => i18nT("pages.devFleetPage.source_step_fetch"),
	worktree: () => i18nT("pages.devFleetPage.source_step_worktree"),
	build: () => i18nT("pages.devFleetPage.source_step_build"),
	start: () => i18nT("pages.devFleetPage.source_step_start")
};
var STATE_LABEL = {
	pending: () => i18nT("pages.devFleetPage.source_state_pending"),
	active: () => i18nT("pages.devFleetPage.source_state_active"),
	done: () => i18nT("pages.devFleetPage.source_state_done"),
	skipped: () => i18nT("pages.devFleetPage.source_state_skipped"),
	failed: () => i18nT("pages.devFleetPage.source_state_failed")
};
var STOP_LABEL = {
	worktree: () => i18nT("pages.devFleetPage.source_stop_worktree"),
	build: () => i18nT("pages.devFleetPage.source_stop_build"),
	start: () => i18nT("pages.devFleetPage.source_stop_start")
};
var tagIcon = /* @__PURE__ */ jsx(Tag, {
	size: 13,
	className: "lucide-inline",
	"aria-hidden": true
});
var branchIcon = /* @__PURE__ */ jsx(GitBranch, {
	size: 13,
	className: "lucide-inline",
	"aria-hidden": true
});
var prIcon = /* @__PURE__ */ jsx(GitPullRequest, {
	size: 13,
	className: "lucide-inline",
	"aria-hidden": true
});
var prEntry = (p) => ({
	spelling: `pr:${p.number}`,
	key: p.fork ? `pr:${p.number}` : `branch:${p.head}`,
	title: `#${p.number} ${p.title}`,
	sub: i18nT("pages.devFleetPage.source_pr_by", { author: p.author || "—" }),
	group: GROUP.prs(),
	icon: prIcon,
	pr: p
});
/** The number in a pull request's spelling, or `''`. */
var prNumber = (spelling) => /^pr:\s*#?([1-9][0-9]{0,8})$/.exec(spelling)?.[1] ?? "";
/** Every row the picker offers, from the gateway's list, in the order it shows them. */
function sourceEntries(list) {
	const out = [];
	const ch = GROUP.channels();
	out.push({
		spelling: "main",
		title: "main",
		sub: i18nT("pages.devFleetPage.source_main_sub", { commit: list.main.commit.slice(0, 7) }),
		group: ch,
		icon: branchIcon
	});
	out.push(list.nightly.available ? {
		spelling: "nightly",
		title: "nightly",
		sub: i18nT("pages.devFleetPage.source_nightly_sub", {
			commit: list.nightly.commit.slice(0, 7),
			built: list.nightly.built || "—"
		}),
		group: ch,
		icon: tagIcon
	} : {
		spelling: "nightly",
		title: "nightly",
		sub: list.nightly.note,
		group: ch,
		icon: tagIcon,
		disabled: true
	});
	const newest = (kind, v) => kind === "insider" && !v.includes("-") ? `stable:${v}` : `${kind}:${v}`;
	if (list.insiderNewest) out.push({
		spelling: "insider",
		key: newest("insider", list.insiderNewest),
		title: "insider",
		sub: i18nT("pages.devFleetPage.source_newest", { version: list.insiderNewest }),
		group: ch,
		icon: tagIcon
	});
	if (list.stableNewest) out.push({
		spelling: "stable",
		key: `stable:${list.stableNewest}`,
		title: "stable",
		sub: i18nT("pages.devFleetPage.source_newest", { version: list.stableNewest }),
		group: ch,
		icon: tagIcon
	});
	if (list.lts.length) out.push({
		spelling: "lts",
		key: `lts:${list.lts[0].version}`,
		title: "lts",
		sub: i18nT("pages.devFleetPage.source_newest", { version: list.lts[0].version }),
		group: ch,
		icon: tagIcon
	});
	for (const [kind, rows] of [
		["insider", list.insider],
		["stable", list.stable],
		["lts", list.lts]
	]) for (const r of rows) out.push({
		spelling: `${kind}:${r.version}`,
		title: `v${r.version}`,
		sub: r.commit.slice(0, 7),
		group: GROUP[kind](),
		icon: tagIcon
	});
	for (const c of list.channels) {
		const ownerOnly = c.ownerOnly ? i18nT("pages.devFleetPage.source_owner_only_remote", { remote: c.remote }) : void 0;
		const sub = c.error || (c.pinned ? i18nT("pages.devFleetPage.source_channel_pinned", { label: c.label }) : c.versions.length ? i18nT("pages.devFleetPage.source_newest", { version: c.versions[0] }) : i18nT("pages.devFleetPage.source_channel_empty"));
		out.push({
			spelling: `channel:${c.id}`,
			title: c.label,
			sub,
			group: GROUP.configured(),
			icon: tagIcon,
			ownerOnly,
			disabled: !!c.error || !c.versions.length
		});
		if (!c.pinned) for (const v of c.versions.slice(1, CHANNEL_ROWS)) out.push({
			spelling: `channel:${c.id}:${v}`,
			title: `${c.label} ${v}`,
			group: GROUP.configured(),
			icon: tagIcon,
			ownerOnly
		});
	}
	for (const p of list.prs ?? []) out.push(prEntry(p));
	for (const b of list.branches) out.push({
		spelling: `branch:${b.name}`,
		title: b.name,
		sub: b.commit.slice(0, 7),
		group: GROUP.branches(),
		icon: branchIcon
	});
	return out;
}
function matches(e, q) {
	if (!q) return true;
	return `${e.spelling} ${e.title} ${e.sub ?? ""}`.toLowerCase().includes(q);
}
function StepIcon({ state }) {
	const p = {
		size: 14,
		className: "lucide-inline",
		"aria-hidden": true
	};
	if (state === "done") return /* @__PURE__ */ jsx(CircleCheck, {
		...p,
		style: { color: "var(--ok)" }
	});
	if (state === "failed") return /* @__PURE__ */ jsx(CircleX, {
		...p,
		style: { color: "var(--danger)" }
	});
	if (state === "active") return /* @__PURE__ */ jsx(LoaderCircle, {
		...p,
		className: "lucide-inline animate-spin"
	});
	if (state === "skipped") return /* @__PURE__ */ jsx(MinusCircle, {
		...p,
		style: { color: "var(--muted)" }
	});
	return /* @__PURE__ */ jsx(CircleDashed, {
		...p,
		style: { color: "var(--muted)" }
	});
}
/** The chain's steps as one list, then how it ended. */
function SourceProgress({ job }) {
	return /* @__PURE__ */ jsxs("div", {
		"data-testid": "source-progress",
		children: [
			/* @__PURE__ */ jsx("p", {
				className: "text-sm",
				style: { margin: "0 0 8px" },
				children: i18nT("pages.devFleetPage.source_job_head", {
					source: job.label || job.source,
					host: job.host === "local" ? i18nT("pages.devFleetPage.this_computer") : job.host
				})
			}),
			/* @__PURE__ */ jsx("ol", {
				className: "dfl-steps",
				"aria-label": i18nT("pages.devFleetPage.source_steps"),
				children: job.steps.map((s) => /* @__PURE__ */ jsxs("li", {
					"data-state": s.state,
					"data-testid": `source-step-${s.key}`,
					children: [
						/* @__PURE__ */ jsx(StepIcon, { state: s.state }),
						/* @__PURE__ */ jsx("span", { children: STEP_LABEL[s.key] ? STEP_LABEL[s.key]() : s.key }),
						/* @__PURE__ */ jsx("span", {
							className: "dfl-mut",
							children: STATE_LABEL[s.state] ? STATE_LABEL[s.state]() : s.state
						})
					]
				}, s.key))
			}),
			job.status === "failed" ? /* @__PURE__ */ jsx("div", {
				style: { marginTop: 10 },
				children: /* @__PURE__ */ jsx(ErrorNotice, {
					message: codeSentence(job.code) || job.error || job.code,
					variant: "inline",
					testId: "source-job-error"
				})
			}) : null,
			job.status === "done" ? /* @__PURE__ */ jsxs("p", {
				className: "dfl-note",
				role: "status",
				"data-testid": "source-job-done",
				children: [job.steps[job.steps.length - 1]?.state === "done" ? i18nT("pages.devFleetPage.source_done_up", { name: job.name }) : i18nT("pages.devFleetPage.source_done_stopped", { name: job.name }), job.detail ? ` ${job.detail}` : ""]
			}) : null
		]
	});
}
function SourcePickerDialog({ open, onClose, host, hostLabel, preset, onEnded }) {
	const uid = useId();
	const [list, setList] = useState(null);
	const [listError, setListError] = useState(null);
	const [q, setQ] = useState("");
	const [pick, setPick] = useState(preset?.source ?? "");
	const [stopAfter, setStopAfter] = useState(preset?.stopAfter ?? "start");
	const [forkOk, setForkOk] = useState(false);
	const [starting, setStarting] = useState(false);
	const [startError, setStartError] = useState(null);
	const [started, setStarted] = useState(null);
	const autoStarted = useRef(false);
	const sent = useRef(null);
	const job = useSourceJob(started, onEnded);
	useEffect(() => {
		if (!open) return;
		let live = true;
		setListError(null);
		fetchSources().then((l) => {
			if (live) setList(l);
		}).catch((e) => {
			if (live) setListError(errText(e));
		});
		return () => {
			live = false;
		};
	}, [open]);
	const entries = useMemo(() => list ? sourceEntries(list) : [], [list]);
	const ql = q.trim().toLowerCase();
	const shown = entries.filter((e) => matches(e, ql));
	const typed = ql ? typedSpelling(q) : "";
	const typedEntry = typed && !entries.some((e) => e.spelling === typed) ? {
		spelling: typed,
		title: i18nT("pages.devFleetPage.source_use_typed", { text: typed }),
		group: "",
		icon: /* @__PURE__ */ jsx(RefreshCw, {
			size: 13,
			className: "lucide-inline",
			"aria-hidden": true
		})
	} : null;
	const listed = entries.find((e) => e.spelling === pick);
	const unlisted = (list || listError) && !listed ? prNumber(pick) : "";
	const [onePr, setOnePr] = useState(void 0);
	useEffect(() => {
		setOnePr(void 0);
		if (!open || !unlisted) return;
		let live = true;
		fetchPr(unlisted).catch(() => null).then((p) => {
			if (live) setOnePr(p?.number === Number(unlisted) ? p : null);
		});
		return () => {
			live = false;
		};
	}, [open, unlisted]);
	const readPr = unlisted && onePr?.number === Number(unlisted) ? onePr : null;
	const chosen = listed ?? (readPr ? {
		...prEntry(readPr),
		spelling: pick
	} : pick ? {
		spelling: pick,
		title: pick,
		group: "",
		icon: null
	} : null);
	/** Nothing says yet whose code it is, so it cannot start. */
	const prUnread = !!prNumber(pick) && !chosen?.pr;
	const fork = chosen?.pr?.fork ? chosen.pr : null;
	const existing = chosen && list ? list.existing[chosen.key ?? chosen.spelling] : void 0;
	const canStart = !!chosen && !chosen.disabled && !starting && !job && !prUnread && (!fork || forkOk && !!fork.commit);
	async function start() {
		if (!chosen || prUnread || fork && (!forkOk || !fork.commit)) return;
		await send({
			source: chosen.spelling,
			stop_after: stopAfter,
			...host ? { host } : {},
			...fork ? {
				confirm_fork: fork.number,
				confirm_head: fork.commit
			} : {}
		});
	}
	async function send(req) {
		sent.current = req;
		setStarting(true);
		setStartError(null);
		try {
			const j = await startSource(req, i18nT("pages.devFleetPage.source_start_failed"));
			setStarted(j);
		} catch (e) {
			setStartError(errText(e));
		} finally {
			setStarting(false);
		}
	}
	useEffect(() => {
		if (open && preset?.autoStart && preset.source && !autoStarted.current && (!prUnread || pick !== preset.source)) {
			autoStarted.current = true;
			if (!fork && pick === preset.source) start();
		}
	}, [
		open,
		preset?.autoStart,
		preset?.source,
		prUnread,
		pick
	]);
	useEffect(() => {
		setForkOk(false);
	}, [pick, fork?.commit]);
	const groups = [];
	for (const e of shown) {
		const last = groups[groups.length - 1];
		if (last && last[0] === e.group) last[1].push(e);
		else groups.push([e.group, [e]]);
	}
	const capped = (g, rows) => g === GROUP.branches() || g === GROUP.prs() ? rows.slice(0, LIST_ROWS) : rows;
	const startLabel = existing ? i18nT("pages.devFleetPage.source_update_rebuild") : stopAfter === "start" ? i18nT("pages.devFleetPage.source_start") : stopAfter === "build" ? i18nT("pages.devFleetPage.source_build") : i18nT("pages.devFleetPage.source_make_worktree");
	return /* @__PURE__ */ jsx(Modal, {
		open,
		onClose,
		title: i18nT("pages.devFleetPage.new_pod_from_source"),
		maxWidth: 640,
		footer: /* @__PURE__ */ jsxs(Fragment, { children: [
			/* @__PURE__ */ jsx(Btn, {
				onClick: onClose,
				children: job ? i18nT("pages.devFleetPage.close") : i18nT("pages.devFleetPage.cancel")
			}),
			job ? null : /* @__PURE__ */ jsx(Btn, {
				primary: true,
				onClick: () => {
					start();
				},
				disabled: !canStart,
				"aria-busy": starting,
				"data-testid": "source-start",
				children: startLabel
			}),
			job?.status === "failed" && job.code === "pod_reset_needs_yes" ? /* @__PURE__ */ jsx(Btn, {
				danger: true,
				disabled: starting,
				"aria-busy": starting,
				"data-testid": "source-reset",
				onClick: () => {
					if (sent.current) send({
						...sent.current,
						confirm_reset: true
					});
				},
				children: i18nT("pages.devFleetPage.source_reset_go")
			}) : null
		] }),
		children: job ? /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsx(SourceProgress, { job }), startError ? /* @__PURE__ */ jsx("div", {
			style: { marginTop: 10 },
			children: /* @__PURE__ */ jsx(ErrorNotice, {
				message: startError,
				variant: "inline",
				testId: "source-start-error"
			})
		}) : null] }) : /* @__PURE__ */ jsxs(Fragment, { children: [
			/* @__PURE__ */ jsx("p", {
				className: "text-sm text-muted",
				style: { margin: "0 0 10px" },
				"data-testid": "source-where",
				children: i18nT("pages.devFleetPage.source_help", { host: hostLabel })
			}),
			/* @__PURE__ */ jsx(SearchInput, {
				placeholder: i18nT("pages.devFleetPage.source_search"),
				value: q,
				onChange: (e) => setQ(e.target.value),
				"aria-label": i18nT("pages.devFleetPage.source_search")
			}),
			listError ? /* @__PURE__ */ jsx("div", {
				style: { marginTop: 10 },
				children: /* @__PURE__ */ jsx(ErrorNotice, {
					title: i18nT("pages.devFleetPage.source_list_failed"),
					message: listError,
					variant: "inline",
					testId: "source-list-error"
				})
			}) : null,
			!list && !listError ? /* @__PURE__ */ jsx("p", {
				className: "dfl-note",
				role: "status",
				children: "…"
			}) : null,
			/* @__PURE__ */ jsxs("div", {
				className: "dfl-picker",
				role: "radiogroup",
				"aria-label": i18nT("pages.devFleetPage.source_choose"),
				children: [
					typedEntry ? /* @__PURE__ */ jsx(PickRow, {
						e: typedEntry,
						uid,
						pick,
						setPick
					}) : null,
					groups.map(([g, rows]) => /* @__PURE__ */ jsxs("div", {
						role: "group",
						"aria-label": g,
						children: [
							/* @__PURE__ */ jsx("div", {
								className: "dfl-pick-h",
								children: g
							}),
							capped(g, rows).map((e) => /* @__PURE__ */ jsx(PickRow, {
								e,
								uid,
								pick,
								setPick
							}, e.spelling)),
							capped(g, rows).length < rows.length ? /* @__PURE__ */ jsx("p", {
								className: "dfl-mut",
								style: { margin: "4px 10px" },
								children: i18nT("pages.devFleetPage.source_more_rows", { n: fmtNumber$1(rows.length - LIST_ROWS) })
							}) : null
						]
					}, g)),
					list && (list.older.stable > 0 || list.older.insider > 0) ? /* @__PURE__ */ jsx("p", {
						className: "dfl-mut",
						style: {
							margin: "6px 10px",
							whiteSpace: "normal"
						},
						"data-testid": "source-older",
						children: i18nT("pages.devFleetPage.source_older", {
							stable: fmtNumber$1(list.older.stable),
							insider: fmtNumber$1(list.older.insider)
						})
					}) : null,
					list && list.prs === null ? /* @__PURE__ */ jsx("p", {
						className: "dfl-mut",
						style: {
							margin: "6px 10px",
							whiteSpace: "normal"
						},
						children: i18nT("pages.devFleetPage.source_no_gh")
					}) : null
				]
			}),
			list?.channelProblems.map((p) => /* @__PURE__ */ jsx("p", {
				className: "dfl-note",
				role: "note",
				"data-testid": "source-channel-problem",
				children: i18nT("pages.devFleetPage.source_channel_skipped", { reason: p })
			}, p)),
			/* @__PURE__ */ jsxs("fieldset", {
				className: "dfl-fs",
				style: { marginTop: 12 },
				children: [/* @__PURE__ */ jsx("legend", {
					className: "dfl-fld",
					children: i18nT("pages.devFleetPage.source_stop_after")
				}), /* @__PURE__ */ jsx("div", {
					className: "dfl-seg",
					children: STOP_AFTER.map((s) => /* @__PURE__ */ jsxs("label", { children: [/* @__PURE__ */ jsx("input", {
						type: "radio",
						name: `${uid}-stop`,
						value: s,
						checked: stopAfter === s,
						onChange: () => setStopAfter(s)
					}), /* @__PURE__ */ jsx("span", { children: STOP_LABEL[s]() })] }, s))
				})]
			}),
			host && stopAfter !== "worktree" ? /* @__PURE__ */ jsx("p", {
				className: "dfl-note",
				role: "note",
				children: i18nT("pages.devFleetPage.source_remote_builds", { host: hostLabel })
			}) : null,
			existing ? /* @__PURE__ */ jsx("p", {
				className: "dfl-note",
				role: "note",
				"data-testid": "source-existing",
				children: i18nT("pages.devFleetPage.source_existing", { name: existing })
			}) : null,
			chosen?.ownerOnly ? /* @__PURE__ */ jsx("p", {
				className: "dfl-note",
				role: "note",
				children: chosen.ownerOnly
			}) : null,
			fork && fork.commit ? /* @__PURE__ */ jsxs("label", {
				className: "dfl-opt",
				style: { marginTop: 12 },
				"data-testid": "source-fork-confirm",
				children: [/* @__PURE__ */ jsx("input", {
					type: "checkbox",
					checked: forkOk,
					onChange: (e) => setForkOk(e.target.checked)
				}), /* @__PURE__ */ jsx("span", { children: i18nT("pages.devFleetPage.source_fork_confirm", {
					number: String(fork.number),
					author: fork.author || "—",
					commit: fork.commit.slice(0, 12)
				}) })]
			}) : null,
			fork && !fork.commit || unlisted && onePr === null ? /* @__PURE__ */ jsxs("p", {
				className: "dfl-note",
				role: "note",
				"data-testid": "source-fork-no-head",
				children: [i18nT("pages.devFleetPage.source_fork_no_head", { number: fork ? String(fork.number) : unlisted }), list && list.prs === null ? ` ${i18nT("pages.devFleetPage.source_no_gh")}` : null]
			}) : null,
			/* @__PURE__ */ jsxs("p", {
				className: "dfl-note",
				role: "note",
				"data-testid": "source-build-note",
				children: [i18nT("pages.devFleetPage.source_build_note"), /* @__PURE__ */ jsx("span", {
					className: "dfl-tip",
					children: /* @__PURE__ */ jsx(InfoTip, {
						label: i18nT("pages.devFleetPage.source_build_note"),
						text: i18nT("pages.devFleetPage.source_build_tip")
					})
				})]
			}),
			startError ? /* @__PURE__ */ jsx("div", {
				style: { marginTop: 10 },
				children: /* @__PURE__ */ jsx(ErrorNotice, {
					message: startError,
					variant: "inline",
					testId: "source-start-error"
				})
			}) : null
		] })
	});
}
function PickRow({ e, uid, pick, setPick }) {
	return /* @__PURE__ */ jsxs("label", {
		className: "dfl-pick",
		"data-disabled": e.disabled ? "" : void 0,
		"data-testid": `source-row-${e.spelling}`,
		children: [
			/* @__PURE__ */ jsx("input", {
				type: "radio",
				name: `${uid}-src`,
				value: e.spelling,
				checked: pick === e.spelling,
				disabled: e.disabled,
				onChange: () => setPick(e.spelling)
			}),
			/* @__PURE__ */ jsx("span", {
				className: "dfl-pick-i",
				"aria-hidden": true,
				children: e.icon
			}),
			/* @__PURE__ */ jsxs("span", {
				className: "dfl-pick-t",
				children: [/* @__PURE__ */ jsx("span", {
					className: "dfl-pick-n",
					children: e.title
				}), e.sub ? /* @__PURE__ */ jsx("span", {
					className: "dfl-pick-s",
					children: e.sub
				}) : null]
			}),
			e.pr?.fork ? /* @__PURE__ */ jsx(Badge, {
				variant: "warn",
				children: i18nT("pages.devFleetPage.source_fork")
			}) : null
		]
	});
}
/** The worktrees whose source moved on the remote since they were made, each with Pull and rebuild. */
function MovedSourcesStrip({ refresh, onPull }) {
	const [moved, setMoved] = useState([]);
	useEffect(() => {
		let live = true;
		fetchMoved().then((m) => {
			if (live) setMoved(m);
		}).catch(() => {
			if (live) setMoved([]);
		});
		return () => {
			live = false;
		};
	}, [refresh]);
	if (!moved.length) return null;
	return /* @__PURE__ */ jsx("div", {
		className: "dfl-notes",
		"data-testid": "source-moved",
		children: moved.map((m) => /* @__PURE__ */ jsxs("div", {
			className: "dfl-note-item",
			"data-tone": "warn",
			children: [
				/* @__PURE__ */ jsx(RefreshCw, {
					size: 13,
					className: "lucide-inline",
					"aria-hidden": true
				}),
				/* @__PURE__ */ jsx("span", {
					className: "dfl-note-text",
					style: { marginRight: "auto" },
					children: i18nT("pages.devFleetPage.source_moved", {
						name: m.name,
						source: m.source,
						at: m.at.slice(0, 7),
						now: m.now.slice(0, 7)
					})
				}),
				/* @__PURE__ */ jsx(Btn, {
					onClick: () => onPull(m),
					"data-testid": `source-pull-${m.name}`,
					children: i18nT("pages.devFleetPage.source_pull_rebuild")
				})
			]
		}, m.name))
	});
}
// src/DevFleetPageStyles.ts
/**
* The page's layout rules: the hosts rail on the left, and on the right the
* toolbar, the main checkout strip and the row lists. Colours come only from
* the dashboard's theme variables, so light and dark both follow the host.
*
* Below 820px the rail moves above the lists; below 640px a row stacks its
* name, its facts and its actions so nothing clips at 390px.
*/
var MONO = "ui-monospace, SF Mono, Menlo, monospace";
var DEV_FLEET_CSS = `
.dfl{color:var(--text)}
.dfl-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.dfl-two{display:grid;grid-template-columns:232px minmax(0,1fr);gap:16px;align-items:start;margin-top:14px}
.dfl-rail{border:1px solid var(--border);border-radius:12px;background:var(--card);padding:12px}
.dfl-lab{font-size:10.5px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:2px 4px 8px}
.dfl-lab+.dfl-lab,.dfl-lab-gap{margin-top:18px}
.dfl-hosts{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.dfl-hostrow{position:relative;display:block}
.dfl-hlead{display:inline-flex;align-items:center;gap:8px;flex:none;height:18px}
.dfl-host>.dfl-hname{flex:1 1 auto;min-width:0}
.dfl-hn{display:block;min-width:0;white-space:normal;overflow-wrap:anywhere;line-height:18px}
.dfl-hostrow[data-removable]>.dfl-host .dfl-hn{padding-right:22px}
.dfl-hsub{display:block;min-width:0;white-space:normal;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.dfl-host>small{margin-left:auto;padding-left:6px;font-size:11.5px;color:var(--muted);white-space:nowrap;align-self:center}
.dfl-hdetails{margin:0 10px 6px 54px}
.dfl-host{display:flex;align-items:flex-start;gap:9px;width:100%;min-width:0;padding:8px 10px;border-radius:9px;border:1px solid transparent;background:transparent;color:var(--text);font-size:13px;cursor:pointer;text-align:left}
.dfl-host:hover{background:var(--bg-hover)}
.dfl-host[aria-pressed="true"]{border-color:var(--accent);background:var(--accent-subtle)}
.dfl-host:focus-visible,.dfl-add:focus-visible,.dfl-x:focus-visible,.dfl-expand:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.dfl-hsub{font-size:11.5px;color:var(--muted);margin-top:1px}
.dfl-hsub[data-tone="danger"]{color:var(--danger)}
.dfl-x{position:absolute;top:5px;right:4px;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;flex:none;border-radius:7px;border:0;background:transparent;color:var(--muted);cursor:pointer}
.dfl-x:hover{color:var(--danger);background:var(--bg-hover)}
.dfl-add{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;padding:8px;margin-top:8px;border-radius:9px;border:1px dashed var(--border-strong);background:transparent;color:var(--muted);font-size:12.5px;cursor:pointer}
.dfl-add:hover{color:var(--text);background:var(--bg-hover)}
.dfl-dot{width:8px;height:8px;border-radius:50%;flex:none;display:inline-block}
.dfl-tools{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.dfl-tools>*{flex:none;white-space:nowrap}
.dfl-tools>.dfl-search{flex:1 1 160px;min-width:120px}
.dfl-chip{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 11px;border-radius:999px;border:1px solid color-mix(in srgb,var(--warn) 45%,transparent);background:color-mix(in srgb,var(--warn) 10%,transparent);color:var(--text);font-size:12.5px;cursor:pointer}
.dfl-chip:hover{background:color-mix(in srgb,var(--warn) 18%,transparent)}
.dfl-chip:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.dfl-notes{display:flex;flex-direction:column;gap:6px;margin:0 0 12px;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--bg-elevated);font-size:12.5px;line-height:1.55;color:var(--muted)}
.dfl-note-item{display:flex;align-items:flex-start;gap:8px;min-width:0}
.dfl-note-item>svg{flex:none;margin-top:3px}
.dfl-note-item[data-tone="warn"]{color:var(--text)}
.dfl-note-text{min-width:0;overflow-wrap:anywhere}
.dfl-note-code{font-family:${MONO};font-size:11.5px;color:var(--text);padding:1px 5px;border-radius:5px;background:var(--bg);user-select:text}
.dfl-sum{display:flex;flex-wrap:wrap;align-items:center;gap:4px 14px;margin:10px 2px 12px;font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
.dfl-sum b{color:var(--text);font-weight:600}
.dfl-legend{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.dfl-main{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:12px 14px;border:1px solid var(--border);border-radius:12px;background:var(--card);margin-bottom:6px;min-width:0}
.dfl-main-id{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;min-width:0;flex:1 1 220px}
.dfl-main-acts{display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:flex-end;margin-left:auto}
.dfl-main-wide{flex:1 1 100%;min-width:0}
.dfl-name{font-family:${MONO};font-size:13.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.dfl-sub{font-family:${MONO};font-size:11.5px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.dfl-mut{font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap}
.dfl-sec{display:flex;align-items:center;gap:8px;margin:18px 2px 8px;font-size:13px;font-weight:600}
.dfl-sec-row{display:flex;align-items:center;gap:8px}
.dfl-sec-row>.dfl-sec{flex:1;min-width:0}
.dfl-sec-row>button{margin-top:10px;flex:none}
.dfl-picker{max-height:320px;overflow-y:auto;margin-top:10px;border:1px solid var(--border);border-radius:10px;padding:4px 0}
.dfl-pick-h{position:sticky;top:0;z-index:1;padding:6px 10px 4px;font-size:11px;font-weight:600;letter-spacing:.02em;text-transform:uppercase;color:var(--muted);background:var(--card)}
.dfl-pick{display:flex;align-items:center;gap:8px;padding:6px 10px;font-size:13px;cursor:pointer;min-width:0}
.dfl-pick:hover{background:var(--bg-hover)}
.dfl-pick:has(input:checked){background:var(--accent-subtle)}
.dfl-pick:has(input:focus-visible){outline:2px solid var(--accent);outline-offset:-2px}
.dfl-pick[data-disabled]{cursor:default;opacity:.7}
.dfl-pick input{accent-color:var(--accent);margin:0;flex:none}
.dfl-pick-i{display:flex;color:var(--muted);flex:none}
.dfl-pick-t{display:flex;flex-direction:column;min-width:0;flex:1}
.dfl-pick-n{font-family:${MONO};font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dfl-pick-s{font-size:11.5px;color:var(--muted);overflow-wrap:anywhere}
.dfl-steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.dfl-steps li{display:flex;align-items:center;gap:8px;font-size:13px}
.dfl-steps li .dfl-mut{margin-left:auto}
.dfl-reason{display:inline}
.dfl-details{margin-top:6px;font-size:12px;color:var(--muted)}
.dfl-details>summary{cursor:pointer;width:max-content}
.dfl-details-pre{margin:6px 0 0;padding:8px 10px;max-height:240px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-family:ui-monospace,monospace;font-size:11.5px;background:var(--bg);border:1px solid var(--border);border-radius:8px;user-select:text;color:var(--text)}
.dfl-statusline{display:flex;align-items:center;gap:6px;margin:8px 2px 0;font-size:12px}
.dfl-tip{display:inline-flex;align-items:center;vertical-align:-3px;margin-left:4px;white-space:nowrap}
.dfl-statusline .dfl-tip{margin-left:0}
.dfl-tag{display:inline-flex;align-items:center;height:22px;padding:0 9px;border-radius:999px;font-size:11.5px;font-weight:600;white-space:nowrap;border:1px solid var(--border);color:var(--muted)}
.dfl-tag[data-tone="warn"]{border-color:color-mix(in srgb,var(--warn) 45%,transparent);background:color-mix(in srgb,var(--warn) 10%,transparent);color:var(--text)}
.dfl-tag[data-tone="ok"]{border-color:color-mix(in srgb,var(--ok) 45%,transparent);background:color-mix(in srgb,var(--ok) 10%,transparent);color:var(--text)}
.dfl-tag[data-tone="danger"]{border-color:color-mix(in srgb,var(--danger) 45%,transparent);background:color-mix(in srgb,var(--danger) 10%,transparent);color:var(--text)}
.dfl-warnline{white-space:normal;font-size:12px;color:var(--warn);padding-left:20px}
.dfl-codebox{display:flex;flex-direction:column;gap:6px;width:100%;margin:2px 0 8px;padding:8px 10px;border:1px solid var(--border);border-radius:9px;background:var(--bg-elevated);font-size:12px}
.dfl-codebox .dfl-code{font-size:16px;padding:4px 8px}
.dfl-code{font-family:${MONO};font-size:20px;letter-spacing:.12em;padding:8px 12px;border-radius:8px;background:var(--bg-elevated);display:inline-block;user-select:all}
.dfl-count{margin-left:auto;font-size:11.5px;font-weight:500;color:var(--muted);font-variant-numeric:tabular-nums}
.dfl-panel{border:1px solid var(--border);border-radius:12px;background:var(--card);overflow:hidden}
.dfl-item{border-top:1px solid var(--border)}
.dfl-item:first-child{border-top:0}
/* Each row is its own grid, so every column is a fixed width: an auto column would
   line up differently in every row. */
.dfl-row{display:grid;grid-template-columns:minmax(0,1fr) 112px 124px 104px 184px;gap:12px;align-items:center;padding:9px 14px;min-height:50px}
.dfl-row:hover{background:var(--bg-hover)}
.dfl-facts{display:contents}
.dfl-facts>*{min-width:0;overflow:hidden}
.dfl-pr{display:inline-flex;max-width:100%;min-width:0;overflow:hidden}
.dfl-clip{overflow:hidden;text-overflow:ellipsis}
.dfl-path{flex:0 1 auto;max-width:42ch;margin-left:4px}
.dfl-acts{display:flex;gap:6px;justify-content:flex-end;align-items:center;flex-wrap:wrap;min-width:0}
.dfl-wide{grid-column:2 / -1;min-width:0}
.dfl-namecell{min-width:0}
.dfl-line{display:flex;align-items:center;gap:6px;min-width:0}
.dfl-line2{display:flex;align-items:center;gap:8px;margin-top:2px;min-width:0;padding-left:20px}
.dfl-expand{display:flex;align-items:center;gap:6px;min-width:0;padding:0;border:0;background:none;color:inherit;cursor:pointer;text-align:left}
.dfl-stage{display:inline-flex;align-items:center;gap:7px;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dfl-extra{padding:0 14px}
.dfl-extra:empty{display:none}
.dfl-detail{padding:2px 0 14px 20px;font-size:12px;min-width:0}
.dfl-log{margin:0 0 10px;padding:8px 10px;max-height:180px;overflow:auto;font-size:11px;line-height:1.45;background:var(--bg);border:1px solid var(--border);border-radius:8px;white-space:pre-wrap;word-break:break-all}
.dfl-empty{margin:14px;border:1px dashed var(--border);border-radius:10px;padding:14px 10px;text-align:center;font-size:12px;color:var(--muted)}
.dfl-legacy{display:block;width:100%;margin-top:8px;padding:7px 10px;text-align:left;font-size:11.5px;color:var(--muted);background:transparent;border:1px dashed var(--border);border-radius:8px;cursor:pointer}
.dfl-legacy:hover{color:var(--text);background:var(--bg-hover)}
/* An action inside a line of text (Change, Turn off, Close link): text-sized, never a box. */
.dfl-link{display:inline;width:auto;margin:0;padding:0;border:0;background:none;font:inherit;font-size:11.5px;color:var(--accent);cursor:pointer;text-decoration:underline;text-underline-offset:2px;white-space:nowrap}
.dfl-link:hover{color:var(--text)}
/* A line whose parts may not fit beside each other: they wrap inside their cell. */
.dfl-line2.dfl-wrap{flex-wrap:wrap;row-gap:2px}
/* A row's one Details: its summary at rest, its lines inside, each starting at the name. */
.dfl-rowdetails{display:block}
.dfl-rowdetails>.dfl-line2{padding-left:0}
/* A remote pod's one state, its one fact and its one action, at the right of the row. */
.dfl-remote-state{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;min-width:0}
.dfl-line2.dfl-wrap>*{min-width:0;max-width:100%}
.dfl-fld{display:block;font-size:12px;color:var(--muted);margin:12px 0 5px}
.dfl-inp{display:block;box-sizing:border-box;width:100%;height:34px;padding:0 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--text);font-size:13px;font-family:${MONO}}
.dfl-inp:focus{outline:none;border-color:var(--accent)}
.dfl-inp:disabled{opacity:.6}
.dfl-prefixed{display:flex;align-items:center;min-width:0}
.dfl-prow{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.dfl-prow>select,.dfl-prow>.dfl-prefixed{flex:1 1 180px;min-width:0}
.dfl-inp.dfl-inp-sm{width:118px;flex:none}
.dfl-options{margin-top:12px;border:1px solid var(--border);border-radius:9px;padding:0 11px}
.dfl-options>summary{display:flex;align-items:center;gap:10px;min-height:38px;cursor:pointer;font-size:13px;color:var(--text)}
.dfl-options-sum{margin-left:auto;font-size:12px;color:var(--muted);font-family:${MONO};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.dfl-options[open]{padding-bottom:10px}
.dfl-prefix{flex:none;height:34px;line-height:34px;padding:0 8px;border:1px solid var(--border);border-right:0;border-radius:8px 0 0 8px;color:var(--muted);font-size:13px;font-family:${MONO};white-space:nowrap}
.dfl-prefix+.dfl-inp{border-radius:0 8px 8px 0;min-width:0}
.dfl-fs{border:0;margin:0;padding:0;min-width:0}
.dfl-opt{display:flex;align-items:center;gap:10px;padding:9px 11px;border-radius:9px;border:1px solid var(--border);margin-bottom:6px;font-size:13px;cursor:pointer;color:var(--text)}
.dfl-opt:has(input:checked){border-color:var(--accent);background:var(--accent-subtle)}
.dfl-opt:has(input:focus-visible){outline:2px solid var(--accent);outline-offset:1px}
.dfl-opt input{accent-color:var(--accent);margin:0;flex:none}
.dfl-opt-sub{display:block;font-size:12px;color:var(--muted)}
.dfl-opt:has(>.dfl-tag){flex-wrap:wrap;row-gap:6px}
.dfl-opt>.dfl-tag{margin-left:auto}
.dfl-seg{display:inline-flex;flex-wrap:wrap;border:1px solid var(--border);border-radius:8px;overflow:hidden}
.dfl-seg label{position:relative;cursor:pointer}
.dfl-seg input{position:absolute;opacity:0;width:1px;height:1px}
.dfl-seg span{display:block;padding:7px 11px;font-size:12px;color:var(--muted);border-left:1px solid var(--border)}
.dfl-seg label:first-of-type span{border-left:0}
.dfl-seg input:checked+span{background:var(--accent-subtle);color:var(--text);font-weight:600}
.dfl-seg input:focus-visible+span{outline:2px solid var(--accent);outline-offset:-2px}
.dfl-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 12px}
.dfl-note{margin-top:12px;padding:8px 10px;border-radius:8px;background:var(--bg-elevated);font-size:12px;color:var(--muted)}
.dfl-keyrow{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:12px;font-size:13px}
@media (max-width:820px){.dfl-two{grid-template-columns:minmax(0,1fr)}}
@media (max-width:640px){
  .dfl-row{grid-template-columns:minmax(0,1fr) auto;gap:6px 10px}
  .dfl-facts{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;grid-column:1 / -1;grid-row:2;padding-left:20px}
  .dfl-wide{grid-column:1 / -1}
  .dfl-grid2{grid-template-columns:minmax(0,1fr)}
  .dfl-detail{padding-left:0}
  .dfl-path{display:none}
}
`;
// src/DevFleetPage.tsx
/**
* Dev Fleet — worktree management page ported to the Kiro Crew SPA.
* Manages git worktrees, pod instances, hosts, syncing, pruning, and rebasing.
*
* The layout: a hosts rail on the left (this computer, other hosts, Add host,
* Pod sign-in); on the right the toolbar, the main checkout strip, "Pods on
* <host>" and "Branches".
*
* This file is the page's import path. It keeps the page's state, effects and
* actions (their poll loops and toasts, and the page assigns the notification
* bus's module state), that bus, the log-window merge and the relative-time
* label. The owners beside it take new work for their part:
* devFleetPageModel.ts (types and React-free logic), DevFleetPageMenus.tsx (row
* menus and confirms), DevFleetPageRow.tsx (a row's parts), DevFleetPageList.tsx
* (the toolbar, the main strip and the row lists), DevFleetPageHosts.tsx (the
* hosts rail), DevFleetPageHostDialogs.tsx (Add host and Pod sign-in),
* DevFleetPagePrune.tsx (the prune dialogs), DevFleetPageNotices.tsx (the
* notices above the layout) and DevFleetPageStyles.ts (the layout's CSS). The
* hosts and sign-in routes are reached only through devFleetHosts.ts.
*/
var _hostNotify = null;
var _toastListeners = /* @__PURE__ */ new Set();
var _actionErrorListeners = /* @__PURE__ */ new Set();
var _lastActionError = null;
var _toastSeq = 1;
function notify(msg, opts) {
	const t = {
		id: _toastSeq++,
		msg,
		type: opts?.type || "info"
	};
	if (t.type === "error") {
		_lastActionError = msg;
		_actionErrorListeners.forEach((fn) => fn(msg));
	} else _toastListeners.forEach((fn) => fn(t));
	if (!_hostNotify) return;
	try {
		_hostNotify(msg, { type: opts?.type === "error" ? "error" : opts?.type === "success" ? "success" : "info" });
	} catch {}
}
var LOG_GAP_MARKER = "[… lines missed …]";
/** How long the row shows the page's own pod action's answer while the fleet disagrees. */
var ACT_HOLD_MS = 6e4;
function mergeLogWindow(buffer, window) {
	if (!window.length) return buffer;
	if (!buffer.length) return window.slice();
	const max = Math.min(buffer.length, window.length);
	let overlap = 0;
	for (let k = max; k > 0; k--) {
		let match = true;
		for (let i = 0; i < k; i++) if (buffer[buffer.length - k + i] !== window[i]) {
			match = false;
			break;
		}
		if (match) {
			overlap = k;
			break;
		}
	}
	if (overlap === 0) return buffer.concat([LOG_GAP_MARKER], window);
	return buffer.concat(window.slice(overlap));
}
/** The UPDATED column's age, worded by the active locale. A timestamp ahead of
*  this clock reads "now", as it always has, rather than "in 5m". */
function relTime(epoch) {
	if (!epoch) return "";
	return fmtRelative(Math.min(epoch * 1e3, Date.now()));
}
/**
* Whether the page's tab is visible. The host list and remote pod reads stop
* while it is hidden: each is Security Event Log rows in Kiro Crew, and a
* remote read is a Run Command on the host.
*/
function usePageVisible() {
	const read = () => typeof document === "undefined" || document.visibilityState !== "hidden";
	const [visible, setVisible] = useState(read);
	useEffect(() => {
		const on = () => setVisible(read());
		document.addEventListener("visibilitychange", on);
		return () => document.removeEventListener("visibilitychange", on);
	}, []);
	return visible;
}
function ToastHost() {
	const [toasts, setToasts] = useState([]);
	useEffect(() => {
		const on = (t) => {
			setToasts((ts) => [...ts, t]);
			window.setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== t.id)), 4e3);
		};
		_toastListeners.add(on);
		return () => {
			_toastListeners.delete(on);
		};
	}, []);
	if (!toasts.length) return null;
	return /* @__PURE__ */ jsx("div", {
		role: "status",
		"aria-live": "polite",
		className: "fixed top-safe-offset-3.5",
		style: {
			left: "50%",
			transform: "translateX(-50%)",
			zIndex: 9997,
			display: "flex",
			flexDirection: "column",
			gap: 6,
			alignItems: "center",
			pointerEvents: "none"
		},
		children: toasts.map((t) => /* @__PURE__ */ jsx("div", {
			style: {
				background: "var(--card)",
				color: "var(--text)",
				border: "1px solid " + (t.type === "error" ? "var(--danger)" : t.type === "success" ? "var(--ok)" : "var(--border)"),
				borderRadius: 8,
				padding: "7px 14px",
				fontSize: 12.5,
				boxShadow: "0 4px 14px rgba(0,0,0,0.25)",
				maxWidth: "min(520px, calc(100vw - 24px))"
			},
			children: t.msg
		}, t.id))
	});
}
function DevFleetPage() {
	_hostNotify = useNotify();
	const { openChat } = useChatLauncher();
	const queryClient = useQueryClient();
	const { data: fleet, isLoading: loading, error: fleetError } = useQuery({
		queryKey: appQueryKey("fleet"),
		queryFn: () => get("/fleet"),
		refetchInterval: POLL_MS$1,
		refetchOnMount: "always"
	});
	useEffect(() => {
		setShownCheckout(fleet?.main_repo);
	}, [fleet?.main_repo]);
	const [checkoutConflict, setCheckoutConflict] = useState(null);
	useEffect(() => {
		setCheckoutConflictListener(setCheckoutConflict);
		return () => setCheckoutConflictListener(null);
	}, []);
	const { data: disk, isError: diskFailed, error: diskError } = useQuery({
		queryKey: appQueryKey("disk"),
		queryFn: () => get("/disk"),
		refetchInterval: 3e4
	});
	const fleetReadable = !!fleet && !fleetError && !fleet.error && !fleet.needs_setup;
	const pageVisible = usePageVisible();
	const remoteInFlightRef = useRef(false);
	const { data: hostsState, error: hostsQueryError } = useQuery({
		queryKey: appQueryKey("hosts"),
		queryFn: fetchHosts,
		enabled: fleetReadable,
		refetchInterval: (query) => hostsPollMs(query.state.data, remoteInFlightRef.current, pageVisible),
		refetchIntervalInBackground: false,
		retry: 1
	});
	const { data: fetchBases } = useQuery({
		queryKey: appQueryKey("fetch-bases", fleet?.main_repo ?? ""),
		queryFn: fetchFetchBases,
		enabled: fleetReadable && !!hostsState?.available && hostsState.capabilities.remotePods,
		retry: 0
	});
	const setFetchBasesOn = (on) => {
		setFetchBases(on).then(() => queryClient.invalidateQueries({ queryKey: appQueryKey("fetch-bases") })).catch((e) => notify(e?.message || String(e), { type: "error" }));
	};
	const { data: signInState, error: signInQueryError } = useQuery({
		queryKey: appQueryKey("sign-in"),
		queryFn: fetchSignIn,
		enabled: fleetReadable,
		retry: 1
	});
	const fleetBackendDown = !!fleetError;
	const { data: devFleetAppStatus, error: appStatusError } = useQuery({
		queryKey: appQueryKey("app-backend-status"),
		queryFn: async () => {
			return await backendStatus();
		},
		enabled: fleetBackendDown,
		refetchInterval: POLL_MS$1,
		retry: false
	});
	const [actionError, setActionError] = useState(() => _lastActionError);
	const actionErrorRef = useRef(null);
	useEffect(() => {
		const on = (msg) => setActionError(msg);
		_actionErrorListeners.add(on);
		return () => {
			_actionErrorListeners.delete(on);
		};
	}, []);
	const dismissActionError = useCallback(() => {
		_lastActionError = null;
		setActionError(null);
	}, []);
	useEffect(() => {
		if (actionError) actionErrorRef.current?.scrollIntoView?.({
			block: "nearest",
			behavior: "smooth"
		});
	}, [actionError]);
	const refetchFleetFresh = useCallback(async () => {
		try {
			const data = await get("/fleet?fresh=1");
			if (data) queryClient.setQueryData(appQueryKey("fleet"), data);
			else queryClient.invalidateQueries({ queryKey: appQueryKey("fleet") });
		} catch {
			queryClient.invalidateQueries({ queryKey: appQueryKey("fleet") });
		}
	}, [queryClient]);
	const invalidateFleet = useCallback(() => {
		refetchFleetFresh();
	}, [refetchFleetFresh]);
	const invalidateAll = useCallback(() => {
		refetchFleetFresh();
		queryClient.invalidateQueries({ queryKey: appQueryKey("disk") });
	}, [refetchFleetFresh, queryClient]);
	const [busy, setBusy] = useState({});
	const [picker, setPicker] = useState(null);
	const [acted, setActed] = useState({});
	useEffect(() => {
		setActed((a) => {
			const keep = {};
			for (const [name, v] of Object.entries(a)) {
				const w = fleet?.worktrees?.find((x) => x.name === name);
				if (w && !!w.running !== v.running && Date.now() - v.at <= ACT_HOLD_MS) keep[name] = v;
			}
			return Object.keys(keep).length === Object.keys(a).length ? a : keep;
		});
	}, [fleet]);
	const [movedReads, setMovedReads] = useState(0);
	const [expanded, setExpanded] = useState({});
	const [detail, setDetail] = useState({});
	const [detailLoading, setDetailLoading] = useState({});
	const [prov, setProv] = useState({});
	const [provLogOpen, setProvLogOpen] = useState({});
	const provDoneTimersRef = useRef({});
	const [rebaseResult, setRebaseResult] = useState({});
	const [gatewayError, setGatewayError] = useState(null);
	const [restoreStaged, setRestoreStaged] = useState(false);
	const [restoreDismissed, setRestoreDismissed] = useState(false);
	const [restoreRestartCmd, setRestoreRestartCmd] = useState(null);
	const [restoreNotice, setRestoreNotice] = useState(null);
	const restorePending = restoreStaged || fleet?.restore_restart_pending === true;
	useEffect(() => {
		const nothingPending = fleet?.live_target_pinned === false && fleet?.restore_restart_pending === false;
		if (fleet?.restore_restart_pending === true || nothingPending) setRestoreStaged(false);
	}, [fleet?.restore_restart_pending, fleet?.live_target_pinned]);
	const [dismissedUndoKey, setDismissedUndoKey] = useState(readDismissedUndoKey);
	const [podLogs, setPodLogs] = useState({});
	const [podLogsLoading, setPodLogsLoading] = useState({});
	const rebaseTimersRef = useRef({});
	const [q, setQ] = useState("");
	const [sortBy, setSortBy] = useState("status");
	const [showLegacy, setShowLegacy] = useState(false);
	const [selectedHost, setSelectedHost] = useState(null);
	const [launchedHere, setLaunchedHere] = useState([]);
	const [offRail, setOffRail] = useState([]);
	const [forgetAt, setForgetAt] = useState({});
	const [forgotten, setForgotten] = useState(null);
	const [remoteShipped, setRemoteShipped] = useState({});
	useEffect(() => {
		if (!launchedHere.length || !hostsState?.available) return;
		const ended = hostsState.hosts.find((h) => launchedHere.includes(h.id) && (hostTakesPods(h) || [
			"done",
			"failed",
			"cancelled"
		].includes(h.status)));
		if (!ended) return;
		setSelectedHost(ended.id);
		setLaunchedHere((l) => l.filter((id) => id !== ended.id));
	}, [hostsState, launchedHere]);
	/** The remote host chosen in the rail, or null for this computer. */
	const chosenRemote = selectedHost && hostsState?.available ? hostsState.hosts.find((h) => h.id === selectedHost && h.kind !== "local") ?? null : null;
	const remoteHostId = () => chosenRemote ? chosenRemote.jobId || chosenRemote.id : null;
	const remotePodsOn = !!(hostsState?.available && hostsState.capabilities.remotePods);
	const maxPodsPerHost = remotePodsOn && hostsState?.available ? hostsState.limits?.maxPodsPerHost ?? 0 : 0;
	const remotePodNames = chosenRemote && remotePodsOn ? chosenRemote.podNames : [];
	const remotePodReads = useQueries({ queries: remotePodNames.map((podName) => ({
		queryKey: appQueryKey("host-pod", remoteHostId(), podName),
		queryFn: () => fetchRemotePod(remoteHostId(), podName),
		refetchInterval: (query) => remotePodPollMs(query.state.data, pageVisible, !!query.state.error),
		refetchIntervalInBackground: false,
		retry: false
	})) });
	const remotePods = {};
	const remotePodUnread = {};
	remotePodNames.forEach((podName, i) => {
		const r = remotePodRead(remoteHostId(), podName, remotePodReads[i] ?? {});
		remotePods[podName] = r.data;
		remotePodUnread[podName] = r.failed;
	});
	remoteInFlightRef.current = Object.values(remotePods).some((s) => !s || s.inFlight);
	const otherPodKeys = remotePodsOn && hostsState?.available ? hostsState.hosts.filter((h) => h.kind !== "local" && h.id !== chosenRemote?.id && !h.removing).flatMap((h) => h.podNames.map((podName) => ({
		job: h.jobId || h.id,
		podName
	}))) : [];
	const otherPodReads = useQueries({ queries: otherPodKeys.map(({ job, podName }) => ({
		queryKey: appQueryKey("host-pod", job, podName),
		queryFn: () => fetchRemotePod(job, podName),
		refetchInterval: (query) => remotePodPollMs(query.state.data, pageVisible, !!query.state.error),
		refetchIntervalInBackground: false,
		retry: false
	})) });
	const podRead = {};
	otherPodKeys.forEach(({ job, podName }, i) => {
		podRead[job + "/" + podName] = remotePodRead(job, podName, otherPodReads[i] ?? {});
	});
	const chosenJob = remoteHostId();
	if (chosenJob) for (const podName of remotePodNames) podRead[chosenJob + "/" + podName] = {
		data: remotePods[podName],
		failed: remotePodUnread[podName]
	};
	const remoteStartedRef = useRef({});
	const [remoteDismissed, setRemoteDismissed] = useState({});
	const [openLinks, setOpenLinks] = useState({});
	const linkKey = (jobId, name) => jobId + "/" + name;
	const forgetLink = (jobId, name) => setOpenLinks((l) => {
		const n = { ...l };
		delete n[linkKey(jobId, name)];
		return n;
	});
	async function closeLink(name) {
		const host = remoteHostId();
		if (!host) return;
		try {
			await closeRemoteLink(host, name);
			forgetLink(host, name);
			notify(i18nT("pages.devFleetPage.link_closed", { name }), { type: "success" });
		} catch (e) {
			notify(e?.message || String(e), { type: "error" });
		}
	}
	const [addHostOpen, setAddHostOpen] = useState(false);
	const [checkoutOpen, setCheckoutOpen] = useState(false);
	const [signInOpen, setSignInOpen] = useState(false);
	const [notesOpenPref, setNotesOpenPref] = useState(null);
	const [syncRun, setSyncRun] = useState(null);
	const [syncLogOpen, setSyncLogOpen] = useState(false);
	const syncAttachedRef = useRef(false);
	const provAttachedRef = useRef(/* @__PURE__ */ new Set());
	const provInFlightRef = useRef(/* @__PURE__ */ new Set());
	const pollAliveRef = useRef(true);
	const cancelledRunsRef = useRef(/* @__PURE__ */ new Set());
	useEffect(() => {
		pollAliveRef.current = true;
		return () => {
			pollAliveRef.current = false;
		};
	}, []);
	function dismissSync(rid) {
		if (rid) cancelledRunsRef.current.add(rid);
		setSyncRun(null);
		setSyncLogOpen(false);
	}
	async function dismissProv(name) {
		const rid = prov[name]?.rid;
		if (rid) try {
			await post("/pod/provision/dismiss", {
				name,
				run_id: rid
			});
		} catch (e) {
			notify(e?.message || String(e), { type: "error" });
			return;
		}
		let stale = false;
		setProv((p) => {
			if (p[name]?.rid !== rid) {
				stale = true;
				return p;
			}
			const n = { ...p };
			delete n[name];
			return n;
		});
		if (stale) return;
		clearTimeout(provDoneTimersRef.current[name]);
		setProvLogOpen((o) => {
			const n = { ...o };
			delete n[name];
			return n;
		});
		invalidateFleet();
	}
	function toggleProvLog(name) {
		setProvLogOpen((o) => ({
			...o,
			[name]: !o[name]
		}));
	}
	const [confirmReq, setConfirmReq] = useState(null);
	const [restarting, setRestarting] = useState(false);
	const makeLivePending = Object.entries(busy).some(([k, v]) => v && k.endsWith(":makelive"));
	const gatewayMutating = restarting || makeLivePending;
	const liveStateUnknown = fleet?.live_state_known === false;
	const stagedWorktree = fleet?.staged_cancel_available === true ? (fleet?.worktrees || []).find((x) => x.is_staged && !x.is_live) || null : null;
	const liveWorktree = stagedWorktree ? (fleet?.worktrees || []).find((x) => x.is_live && x.path) || null : null;
	const pendingStage = (fleet?.worktrees || []).find((x) => x.is_staged && !x.is_live) || null;
	const [pruneDialog, setPruneDialog] = useState(null);
	const [pruneSelected, setPruneSelected] = useState(/* @__PURE__ */ new Set());
	const [pruneForceSelected, setPruneForceSelected] = useState(/* @__PURE__ */ new Set());
	const [pruneProgress, setPruneProgress] = useState(null);
	const askConfirm = (title, desc, opts) => new Promise((resolve) => setConfirmReq({
		title,
		desc,
		...opts || {},
		resolve
	}));
	const settleConfirm = (val) => setConfirmReq((c) => {
		if (c) c.resolve(val);
		return null;
	});
	const setFlag = (k, v) => setBusy((b) => ({
		...b,
		[k]: v
	}));
	function showRebaseResult(name, res) {
		setRebaseResult((m) => ({
			...m,
			[name]: res
		}));
		clearTimeout(rebaseTimersRef.current[name]);
		rebaseTimersRef.current[name] = setTimeout(() => setRebaseResult((m) => {
			const n = { ...m };
			delete n[name];
			return n;
		}), res.kind === "ok" ? 15e3 : 6e4);
	}
	function dismissRebaseResult(name) {
		clearTimeout(rebaseTimersRef.current[name]);
		setRebaseResult((m) => {
			const n = { ...m };
			delete n[name];
			return n;
		});
	}
	useEffect(() => {
		if (!fleet?.sync_run_id || syncAttachedRef.current) return;
		if (syncRun?.rid === fleet.sync_run_id) return;
		syncAttachedRef.current = true;
		const rid = fleet.sync_run_id;
		get("/run?id=" + rid).then((run) => {
			if (!run) return;
			const t0 = run.started ? run.started * 1e3 : Date.now();
			const out = run.output || [];
			const last = run.cause || syncFailureTail(out);
			if (run.status === "running") {
				setSyncRun({
					rid,
					status: "running",
					lines: out,
					startedAt: t0,
					stepLabel: run.step_label
				});
				pollSyncRun(rid, t0);
			} else if (run.status === "done" || run.status === "timeout") {
				const okRun = run.exit_code === 0;
				setSyncRun({
					rid,
					status: okRun ? "done" : "error",
					lines: out,
					startedAt: t0,
					exit: run.exit_code,
					last,
					lastIsCause: Boolean(run.cause)
				});
			}
		}).catch(() => {});
	}, [fleet?.sync_run_id]);
	useEffect(() => {
		for (const w of fleet?.worktrees || []) {
			const rid = w.provision_run_id;
			if (!rid || provAttachedRef.current.has(rid)) continue;
			provAttachedRef.current.add(rid);
			const name = w.name;
			get("/run?id=" + rid).then((run) => {
				if (!run) {
					provAttachedRef.current.delete(rid);
					return;
				}
				const t0 = run.started ? run.started * 1e3 : Date.now();
				const lines = run.output || [];
				if (run.status === "running") {
					setProv((p) => ({
						...p,
						[name]: {
							rid,
							status: "running",
							lines,
							startedAt: t0
						}
					}));
					pollProvisionRun(name, rid, t0, lines);
				} else if (run.exit_code !== 0) {
					setProv((p) => ({
						...p,
						[name]: {
							rid,
							status: "failed",
							failed: true,
							lines,
							startedAt: t0,
							exit: run.exit_code ?? null
						}
					}));
					setProvLogOpen((o) => ({
						...o,
						[name]: true
					}));
				}
			}).catch(() => {
				provAttachedRef.current.delete(rid);
			});
		}
	}, [fleet?.worktrees]);
	const [, setTick] = useState(0);
	const provTicking = Object.values(prov).some((p) => !!p && (p.status === "running" || p.status === "starting"));
	useEffect(() => {
		if ((!syncRun || syncRun.status !== "running") && !provTicking) return;
		const t = setInterval(() => setTick((n) => n + 1), 1e3);
		return () => clearInterval(t);
	}, [syncRun?.status, provTicking]);
	async function pollSyncRun(rid, startedAt) {
		if (_activeSyncPolls.has(rid)) {
			_syncStateRelay(rid, startedAt);
			return;
		}
		_activeSyncPolls.add(rid);
		try {
			await _pollSyncRunLoop(rid, startedAt);
		} finally {
			_activeSyncPolls.delete(rid);
		}
	}
	async function _syncStateRelay(rid, startedAt) {
		for (let i = 0; i < 900; i++) {
			await sleep(2e3);
			if (!pollAliveRef.current) return;
			if (cancelledRunsRef.current.has(rid)) return;
			let run = null;
			try {
				run = await get("/run?id=" + rid);
			} catch {
				continue;
			}
			if (!run) continue;
			const t0 = run.started ? run.started * 1e3 : startedAt;
			const out = run.output || [];
			const last = run.cause || syncFailureTail(out);
			if (run.status === "done" || run.status === "timeout") {
				const okRun = run.exit_code === 0;
				setSyncRun({
					rid,
					status: okRun ? "done" : "error",
					lines: out,
					startedAt: t0,
					exit: run.exit_code,
					last,
					lastIsCause: Boolean(run.cause)
				});
				return;
			}
			setSyncRun({
				rid,
				status: "running",
				lines: out,
				startedAt: t0,
				last,
				lastIsCause: Boolean(run.cause),
				stepLabel: run.step_label
			});
		}
	}
	async function _pollSyncRunLoop(rid, startedAt) {
		for (let i = 0; i < 900; i++) {
			await sleep(2e3);
			if (cancelledRunsRef.current.has(rid)) return;
			let run = null;
			let gone = false;
			try {
				run = await get("/run?id=" + rid);
			} catch (e) {
				if (e?.status === 404) gone = true;
				else continue;
			}
			if (gone || !run) {
				if (gone) {
					setSyncRun({
						rid,
						status: "error",
						lines: [],
						startedAt,
						last: i18nT("pages.devFleetPage.gateway_restarted_mid_sync_run_lost_check_git_st")
					});
					setFlag("__syncmain", false);
					notify(i18nT("pages.devFleetPage.gateway_restarted_mid_sync_run_lost_check_git_st"), { type: "error" });
					return;
				}
				continue;
			}
			const out = run.output || [];
			const t0 = run.started ? run.started * 1e3 : startedAt;
			const last = run.cause || syncFailureTail(out);
			if (run.status === "done" || run.status === "timeout") {
				const okRun = run.exit_code === 0;
				setSyncRun({
					rid,
					status: okRun ? "done" : "error",
					lines: out,
					startedAt: t0,
					exit: run.exit_code,
					last,
					lastIsCause: Boolean(run.cause)
				});
				setFlag("__syncmain", false);
				if (okRun) {
					if (fleet?.gateway_service_active && !restorePending) {
						notify(i18nT("pages.devFleetPage.build_finished_restarting_gateway"), { type: "success" });
						setRestarting(true);
						setGatewayError(null);
						requestRestart().then(async (r) => {
							if (!r.ok) {
								const msg = r.error || i18nT("pages.devFleetPage.restart_failed");
								notify(msg, { type: "error" });
								setGatewayError(msg);
								setRestarting(false);
							} else await awaitGatewayBack(r.startId);
						}).catch((e) => {
							const msg = `${i18nT("pages.devFleetPage.restart_failed")}: ${e?.message || String(e)}`;
							notify(msg, { type: "error" });
							setGatewayError(msg);
							setRestarting(false);
						});
					} else notify(i18nT("pages.devFleetPage.synced_restart_gateway_to_apply_the_new_build"), { type: "success" });
				} else if (run.cause) notify(`${i18nT("pages.devFleetPage.pull_build_failed")}: ${run.cause}`, { type: "error" });
				else notify(i18nT("pages.devFleetPage.pull_build_failed_exit_code_detail", {
					code: run.exit_code,
					detail: last
				}), { type: "error" });
				invalidateFleet();
				return;
			}
			setSyncRun({
				rid,
				status: "running",
				lines: out,
				startedAt: t0,
				last,
				lastIsCause: Boolean(run.cause),
				stepLabel: run.step_label
			});
		}
		setSyncRun((s) => s && s.rid === rid ? {
			...s,
			status: "error",
			last: i18nT("pages.devFleetPage.sync_timed_out")
		} : s);
		setFlag("__syncmain", false);
	}
	async function toggleExpand(name) {
		const open = !expanded[name];
		setExpanded((e) => ({
			...e,
			[name]: open
		}));
		if (open && !detailLoading[name]) {
			setDetailLoading((d) => ({
				...d,
				[name]: true
			}));
			try {
				const dd = await get("/worktree?name=" + encodeURIComponent(name));
				setDetail((d) => ({
					...d,
					[name]: dd
				}));
			} catch (e) {
				setDetail((d) => ({
					...d,
					[name]: { error: e?.message || String(e) }
				}));
			} finally {
				setDetailLoading((d) => ({
					...d,
					[name]: false
				}));
			}
		}
	}
	/** Read the host list and the remote pods' state again. */
	function invalidateRemote() {
		queryClient.invalidateQueries({ queryKey: appQueryKey("hosts") });
		queryClient.invalidateQueries({ queryKey: appQueryKey("host-pod") });
	}
	async function act(name, kind) {
		const flag = name + ":" + kind;
		setFlag(flag, true);
		try {
			if (kind === "open") {
				const w = window.open("about:blank", "_blank");
				if (w) w.opener = null;
				const host = remoteHostId();
				let r;
				try {
					r = await postGateway("/pod-token", host ? {
						name,
						host
					} : { name });
				} catch (e) {
					w?.close();
					throw e;
				}
				if (r?.ok && r.url) {
					if (w) w.location.href = r.url;
					else window.open(r.url, "_blank", "noopener");
					if (r.forward && host) {
						const expires = typeof r.expires_at === "number" && r.expires_at > 0 ? r.expires_at * 1e3 : Date.now() + 72e5;
						setOpenLinks((l) => ({
							...l,
							[linkKey(host, name)]: expires
						}));
						notify(i18nT("pages.devFleetPage.pod_open_forward", {
							name,
							host: chosenRemote?.name ?? host
						}), { type: "info" });
					}
				} else {
					w?.close();
					notify(reasonSummary(r?.error) || i18nT("pages.devFleetPage.token_mint_failed"), { type: "error" });
				}
			} else if (kind === "up") {
				notify(i18nT("pages.devFleetPage.starting_pod_for_name_can_take_1_min", { name }), { type: "info" });
				const host = remoteHostId();
				if (host && chosenRemote && !hostHasPodRoom(chosenRemote, maxPodsPerHost, name)) notify(i18nT("pages.devFleetPage.host_pod_limit", {
					n: fmtNumber$1(chosenRemote.podNames.length),
					max: fmtNumber$1(maxPodsPerHost)
				}), { type: "error" });
				else if (host) {
					const r = await postGateway("/pod-up", {
						name,
						host
					});
					if (r?.ok && r.outcome === "already_running") {
						setRemoteShipped((m) => ({
							...m,
							[linkKey(host, name)]: {
								commit: String(r.commit || ""),
								dirty: r.dirty === true,
								send: remoteSendOf(r),
								at: Date.now()
							}
						}));
						notify(i18nT("pages.devFleetPage.already_running"), { type: "info" });
					} else if (r?.ok) {
						remoteStartedRef.current[name] = Date.now();
						setRemoteShipped((m) => ({
							...m,
							[linkKey(host, name)]: {
								commit: String(r.commit || ""),
								dirty: r.dirty === true,
								send: remoteSendOf(r),
								at: Date.now()
							}
						}));
						if (chosenRemote && selectedHost !== chosenRemote.id) setSelectedHost(chosenRemote.id);
						setRemoteDismissed((d) => ({
							...d,
							[name]: false
						}));
						notify(i18nT("pages.devFleetPage.pod_starting_on_host", {
							name,
							host: chosenRemote?.name ?? host,
							commit: (r.commit || "").slice(0, 7)
						}), { type: "success" });
						if (r.dirty) notify(i18nT("pages.devFleetPage.pod_dirty_not_shipped", { name }), { type: "info" });
					} else notify(reasonSummary(r?.error) || i18nT("pages.devFleetPage.pod_start_failed"), { type: "error" });
					invalidateRemote();
				} else {
					const r = await postGateway("/pod-up", { name });
					const t = outcomeToast(r, i18nT("pages.devFleetPage.pod_up_name", { name }), i18nT("pages.devFleetPage.pod_start_failed"));
					notify(t.text, { type: t.type });
					if (r?.ok) setActed((a) => ({
						...a,
						[name]: {
							running: true,
							port: typeof r.port === "number" ? r.port : void 0,
							at: Date.now()
						}
					}));
					invalidateFleet();
				}
			} else if (kind === "down") {
				const host = remoteHostId();
				const r = await postGateway("/pod-down", host ? {
					name,
					host
				} : { name });
				const t = outcomeToast(r, i18nT("pages.devFleetPage.stopped_name", { name }), i18nT("pages.devFleetPage.failed"));
				notify(t.text, { type: t.type });
				if (host) {
					if (r?.ok) forgetLink(host, name);
					invalidateRemote();
				} else {
					if (r?.ok) setActed((a) => ({
						...a,
						[name]: {
							running: false,
							at: Date.now()
						}
					}));
					invalidateFleet();
				}
			} else if (kind === "restart") {
				const host = remoteHostId();
				const r = await postGateway("/pod-restart", host ? {
					name,
					host
				} : { name });
				const t = outcomeToast(r, i18nT("pages.devFleetPage.restarted_name", { name }), i18nT("pages.devFleetPage.failed"));
				notify(t.text, { type: t.type });
				if (host) invalidateRemote();
				else {
					if (r?.ok) setActed((a) => ({
						...a,
						[name]: {
							running: true,
							at: Date.now()
						}
					}));
					invalidateFleet();
				}
			}
		} catch (e) {
			let code = "";
			if (e instanceof DevFleetApiError) try {
				code = String(JSON.parse(e.body)?.code ?? "");
			} catch {}
			notify(e?.message || String(e), { type: ELSEWHERE_CODES.has(code) ? "info" : "error" });
		} finally {
			setFlag(flag, false);
		}
	}
	function launchQa(name) {
		const prompt = `Dev Fleet QA for worktree '${name}'. Steps: (1) load the pod-e2e skill (it manages pod lifecycle); (2) ensure the pod is up for this worktree; (3) run the pod-e2e QA suite (backend API + Playwright frontend) against that pod; (4) record a short demo video of the pod dashboard with the feature-demo-recording skill; (5) deliver the video and a concise pass/fail summary. English only.`;
		openChat({
			message: prompt,
			autoSend: true
		});
	}
	async function pollProvisionRun(name, rid, startedAt, seed = []) {
		let acc = seed.slice();
		for (let i = 0; i < 900; i++) {
			await sleep(2e3);
			if (!pollAliveRef.current) return;
			let run = null;
			try {
				run = await get("/run?id=" + rid);
			} catch {
				continue;
			}
			if (!run) continue;
			acc = mergeLogWindow(acc, run.output || []);
			const lines = acc;
			if (run.status === "done" && run.code === "provision_elsewhere") {
				notify(codeSentence(run.code) || i18nT("pages.devFleetPage.provision_failed"), { type: "info" });
				setProv((p) => {
					const n = { ...p };
					delete n[name];
					return n;
				});
				invalidateFleet();
				return;
			}
			if (run.status === "done") {
				const ok = run.exit_code === 0;
				notify(ok ? i18nT("pages.devFleetPage.provisioned") : i18nT("pages.devFleetPage.provision_failed_exit_code", { code: run.exit_code }), { type: ok ? "success" : "error" });
				if (ok) {
					setProv((p) => ({
						...p,
						[name]: {
							rid,
							status: "done",
							done: true,
							lines,
							startedAt,
							exit: 0
						}
					}));
					invalidateFleet();
					provDoneTimersRef.current[name] = setTimeout(() => {
						setProv((p) => {
							const n = { ...p };
							delete n[name];
							return n;
						});
						setProvLogOpen((o) => {
							const n = { ...o };
							delete n[name];
							return n;
						});
					}, 2500);
				} else {
					setProv((p) => ({
						...p,
						[name]: {
							rid,
							status: "failed",
							failed: true,
							lines,
							startedAt,
							exit: run.exit_code
						}
					}));
					setProvLogOpen((o) => ({
						...o,
						[name]: true
					}));
					invalidateFleet();
				}
				return;
			}
			if (run.status !== "running") {
				notify(run.status === "timeout" ? i18nT("pages.devFleetPage.provision_timed_out") : i18nT("pages.devFleetPage.provision_failed_status", { status: run.status }), { type: "error" });
				setProv((p) => ({
					...p,
					[name]: {
						rid,
						status: "failed",
						failed: true,
						lines: lines.length ? lines : [i18nT("pages.devFleetPage.provision_failed_status", { status: run.status })],
						startedAt,
						exit: run.exit_code ?? null
					}
				}));
				setProvLogOpen((o) => ({
					...o,
					[name]: true
				}));
				invalidateFleet();
				return;
			}
			setProv((p) => ({
				...p,
				[name]: {
					rid,
					status: "running",
					lines,
					startedAt
				}
			}));
		}
		notify(i18nT("pages.devFleetPage.provision_polling_timed_out_check_pod_logs"), { type: "error" });
		setProv((p) => ({
			...p,
			[name]: {
				rid,
				status: "failed",
				failed: true,
				lines: acc.length ? acc : [i18nT("pages.devFleetPage.provision_polling_timed_out_check_pod_logs")],
				startedAt,
				exit: null
			}
		}));
		setProvLogOpen((o) => ({
			...o,
			[name]: true
		}));
		invalidateFleet();
	}
	async function provision(name) {
		if (provInFlightRef.current.has(name)) return;
		provInFlightRef.current.add(name);
		const startedAt = Date.now();
		clearTimeout(provDoneTimersRef.current[name]);
		setProvLogOpen((o) => {
			const n = { ...o };
			delete n[name];
			return n;
		});
		setProv((p) => ({
			...p,
			[name]: {
				status: "starting",
				lines: [],
				startedAt
			}
		}));
		try {
			const r = await post("/pod/provision", { name });
			if (!r?.run_id) {
				notify(i18nT("pages.devFleetPage.provision_failed_to_start"), { type: "error" });
				setProv((p) => ({
					...p,
					[name]: {
						status: "failed",
						failed: true,
						lines: [i18nT("pages.devFleetPage.provision_failed_to_start")],
						startedAt,
						exit: null
					}
				}));
				setProvLogOpen((o) => ({
					...o,
					[name]: true
				}));
				return;
			}
			if (provAttachedRef.current.has(r.run_id)) return;
			provAttachedRef.current.add(r.run_id);
			await pollProvisionRun(name, r.run_id, startedAt);
		} catch (e) {
			const msg = e?.message || String(e);
			notify(msg, { type: "error" });
			setProv((p) => ({
				...p,
				[name]: {
					status: "failed",
					failed: true,
					lines: [msg],
					startedAt,
					exit: null
				}
			}));
			setProvLogOpen((o) => ({
				...o,
				[name]: true
			}));
		} finally {
			provInFlightRef.current.delete(name);
		}
	}
	async function removeWorktree(name, d) {
		if (d?.is_main) {
			notify(i18nT("pages.devFleetPage.cannot_remove_the_main_worktree"), { type: "error" });
			return;
		}
		const shipped = !!d?.shipped;
		const empty = d && d.own_commits === 0 && d.real_dirty === false;
		const paths = d?.dirty_untracked_paths ?? [];
		const untrackedOnly = d?.dirty_tracked === false && (d?.dirty_untracked ?? 0) > 0 && paths.length === d?.dirty_untracked;
		const files = paths.join(", ");
		const base = shipped ? i18nT("pages.devFleetPage.pr_merged_safe_to_remove_runs_git_worktree_remov") : empty ? i18nT("pages.devFleetPage.empty_worktree_cannot_be_undone") : i18nT("pages.devFleetPage.has_unmerged_work_removing_deletes_permanently");
		const desc = untrackedOnly ? base + " " + i18nT("pages.devFleetPage.discard_untracked_files", {
			count: d?.dirty_untracked ?? 0,
			files
		}) : base;
		if (!await askConfirm(i18nT("pages.devFleetPage.remove_name", { name }), desc, {
			confirmLabel: shipped || empty ? i18nT("pages.devFleetPage.remove") : i18nT("pages.devFleetPage.delete_anyway"),
			danger: true
		})) return;
		setFlag(name + ":remove", true);
		try {
			const r = await post("/worktree/remove", {
				name,
				force: !shipped && !empty,
				discard_untracked_paths: untrackedOnly ? paths : void 0
			});
			const t = outcomeToast(r, i18nT("pages.devFleetPage.removed_name", { name }), i18nT("pages.devFleetPage.failed"));
			notify(t.type === "error" && !r?.code ? r?.error || t.text : t.text, { type: t.type });
			if (r?.ok) invalidateAll();
		} catch (e) {
			notify(e?.message || String(e), { type: "error" });
		} finally {
			setFlag(name + ":remove", false);
		}
	}
	function syncPostFailure(e) {
		let rid;
		let code;
		if (e instanceof DevFleetApiError && e.status === 409) try {
			({run_id: rid, code} = JSON.parse(e.body));
		} catch {}
		return {
			ok: false,
			run_id: typeof rid === "string" && rid ? rid : void 0,
			code: typeof code === "string" && code ? code : void 0,
			error: e?.message || String(e)
		};
	}
	async function syncMain() {
		setFlag("__syncmain", true);
		try {
			const r = await post("/sync", {}).catch(syncPostFailure);
			if (!r?.ok && r?.run_id) {
				setSyncRun({
					rid: r.run_id,
					status: "running",
					lines: [],
					startedAt: Date.now()
				});
				pollSyncRun(r.run_id, Date.now());
				return;
			}
			if (!r?.ok || !r.run_id) {
				const ordinary = !!r?.code && ELSEWHERE_CODES.has(r.code);
				notify((ordinary ? reasonSummary(r?.error) : r?.error) || i18nT("pages.devFleetPage.pull_build_failed_to_start"), { type: ordinary ? "info" : "error" });
				setFlag("__syncmain", false);
				return;
			}
			setSyncRun({
				rid: r.run_id,
				status: "running",
				lines: [],
				startedAt: Date.now()
			});
			pollSyncRun(r.run_id, Date.now());
		} catch (e) {
			notify(e?.message || String(e), { type: "error" });
			setFlag("__syncmain", false);
		}
	}
	async function rebaseWorktree(name) {
		if (!await askConfirm(i18nT("pages.devFleetPage.rebase_name", { name }), i18nT("pages.devFleetPage.fetches_latest_main_and_replays_refused_if_dirty"), { confirmLabel: i18nT("pages.devFleetPage.rebase") })) return;
		setFlag(name + ":rebase", true);
		try {
			const r = await post("/rebase", { name });
			if (r?.ok) {
				const txt = i18nT("pages.devFleetPage.rebased_head", { head: (r.head || "?").slice(0, 7) });
				showRebaseResult(name, {
					kind: "ok",
					text: txt
				});
				notify(txt, { type: "success" });
			} else if (r?.conflict) {
				showRebaseResult(name, {
					kind: "conflict",
					text: i18nT("pages.devFleetPage.conflicts_aborted")
				});
				notify(i18nT("pages.devFleetPage.rebase_conflicts"), { type: "error" });
			} else {
				showRebaseResult(name, {
					kind: "error",
					text: r?.error || i18nT("pages.devFleetPage.rebase_failed")
				});
				notify(r?.error || i18nT("pages.devFleetPage.rebase_failed"), { type: "error" });
			}
			invalidateFleet();
		} catch (e) {
			notify(e?.message || String(e), { type: "error" });
		} finally {
			setFlag(name + ":rebase", false);
		}
	}
	async function pruneShipped() {
		setFlag("__prune", true);
		try {
			const r = await get("/prune-candidates");
			if (!r || r.ok === false) {
				notify(r?.error || i18nT("pages.devFleetPage.prune_preview_failed"), { type: "error" });
				return;
			}
			const cands = r.candidates || [];
			const kept = r.kept || [];
			if (!cands.length && !kept.length) {
				notify(i18nT("pages.devFleetPage.nothing_to_prune"), { type: "info" });
				return;
			}
			setPruneSelected(new Set(cands.map((c) => c.name)));
			setPruneForceSelected(/* @__PURE__ */ new Set());
			setPruneDialog({
				candidates: cands,
				kept,
				scanned: r.scanned || 0
			});
		} catch (e) {
			notify(e?.message || String(e), { type: "error" });
		} finally {
			setFlag("__prune", false);
		}
	}
	async function pruneExecute(rawNames, rawForceNames = [], discardPaths = {}) {
		const names = Array.from(new Set(rawNames));
		const forceNames = Array.from(new Set(rawForceNames));
		const discardNames = Object.keys(discardPaths);
		const allNames = Array.from(/* @__PURE__ */ new Set([
			...names,
			...forceNames,
			...discardNames
		]));
		if (!allNames.length) {
			notify(i18nT("pages.devFleetPage.nothing_selected"), { type: "info" });
			return;
		}
		setPruneDialog(null);
		const seed = Object.fromEntries(allNames.map((n) => [n, {
			status: "pending",
			error: null
		}]));
		setPruneProgress({
			names: allNames,
			items: seed,
			done: 0,
			total: allNames.length,
			running: true
		});
		try {
			const start = await post("/prune-run", {
				names,
				force_names: forceNames,
				discard_untracked_paths: discardPaths
			});
			if (!start || start.ok === false) {
				notify(start?.error || i18nT("pages.devFleetPage.prune_failed_to_start"), { type: "error" });
				setPruneProgress(null);
				return;
			}
			for (let i = 0; i < 400; i++) {
				await sleep(1500);
				if (!pollAliveRef.current) return;
				let st = null;
				try {
					st = await get("/prune-status");
				} catch {
					continue;
				}
				if (!st) continue;
				const raw = st.items || {};
				const backendTotal = Object.keys(raw).length || allNames.length;
				const items = Object.fromEntries(allNames.map((n) => [n, {
					status: raw[n]?.status || "pending",
					error: raw[n]?.error ?? null
				}]));
				const running = st.running !== false && (st.done || 0) < backendTotal;
				if (!running) {
					for (const n of allNames) if (!raw[n]) items[n] = {
						status: "failed",
						error: i18nT("pages.devFleetPage.prune_not_processed")
					};
				}
				setPruneProgress({
					names: allNames,
					items,
					done: st.done || 0,
					total: allNames.length,
					running
				});
				if (!running) {
					const removed = allNames.filter((n) => items[n]?.status === "done").length;
					const failed = allNames.filter((n) => items[n]?.status === "failed").length;
					notify(removed > 0 ? failed > 0 ? i18nT("pages.devFleetPage.pruned_worktrees_some_failed", {
						count: removed,
						failed
					}) : i18nT("pages.devFleetPage.pruned_worktrees", { count: removed }) : i18nT("pages.devFleetPage.prune_failed_count", { count: failed }), { type: removed > 0 ? "success" : "error" });
					invalidateAll();
					setTimeout(() => setPruneProgress(null), 5e3);
					return;
				}
			}
			setPruneProgress(null);
		} catch (e) {
			notify(e?.message || String(e), { type: "error" });
			setPruneProgress(null);
		}
	}
	async function awaitGatewayBack(capturedId) {
		const result = await awaitGatewayBackGlobal(capturedId);
		if (result === "reloaded") return;
		if (result === "aborted") return;
		setRestarting(false);
		const timedOut = i18nT("pages.devFleetPage.gateway_did_not_come_back_within_60s_reload_the");
		notify(timedOut, { type: "error" });
		setGatewayError(timedOut);
	}
	async function requestRestart() {
		const startId = await gatewayStartId();
		try {
			const r = await postHost(RESTART_PATH, {});
			return {
				ok: r?.ok === true,
				error: r?.error,
				startId
			};
		} catch (e) {
			if (!restartHeldByRemoval(e)) throw e;
			return {
				ok: false,
				error: i18nT("pages.devFleetPage.restart_waits_for_removal"),
				startId
			};
		}
	}
	async function restartGateway() {
		if (!await askConfirm(i18nT("pages.devFleetPage.restart_gateway_2"), pendingStage ? i18nT("pages.devFleetPage.restarting_completes_the_pending_cutover_boots", { staged: pendingStage.name }) : i18nT("pages.devFleetPage.applies_the_last_pull_build_the_dashboard_will_b"), { confirmLabel: i18nT("pages.devFleetPage.restart") })) return;
		setRestarting(true);
		setGatewayError(null);
		try {
			const r = await requestRestart();
			if (!r.ok) {
				const msg = r.error || i18nT("pages.devFleetPage.restart_failed");
				notify(msg, { type: "error" });
				setGatewayError(msg);
				setRestarting(false);
				return;
			}
			await awaitGatewayBack(r.startId);
		} catch (e) {
			const msg = `${i18nT("pages.devFleetPage.restart_failed")}: ${e?.message || String(e)}`;
			notify(msg, { type: "error" });
			setGatewayError(msg);
			setRestarting(false);
		}
	}
	async function makeLive(w, opts) {
		const undoing = opts?.undo === true;
		const cancellingStage = !undoing && !!("is_live" in w && w.is_live) && !!stagedWorktree;
		if ("is_live" in w && w.is_live && !cancellingStage) return;
		if (!w.path) {
			notify(i18nT("pages.devFleetPage.cannot_resolve_worktree_path_for_name", { name: w.name }), { type: "error" });
			return;
		}
		const canRestart = fleet?.gateway_service_active === true;
		if (!await askConfirm(undoing ? i18nT("pages.devFleetPage.undo_to_name", { name: w.name }) : cancellingStage ? i18nT("pages.devFleetPage.cancel_staged_cutover_2") : i18nT("pages.devFleetPage.make_name_live", { name: w.name }), cancellingStage ? i18nT("pages.devFleetPage.keeps_name_the_live_target_and_discards_the_stag", {
			name: w.name,
			staged: stagedWorktree?.name ?? ""
		}) : /* @__PURE__ */ jsxs(Fragment, { children: [undoing ? canRestart ? i18nT("pages.devFleetPage.switches_the_live_dashboard_back_to_name_and_restarts", { name: w.name }) : i18nT("pages.devFleetPage.stages_name_as_the_live_target_to_finish_the_undo", {
			name: w.name,
			cmd: fleet?.manual_restart || "kirocrew restart"
		}) : canRestart ? i18nT("pages.devFleetPage.swaps_the_code_behind_the_live_dashboard_to_this") : i18nT("pages.devFleetPage.stages_the_code_behind_the_live_dashboard_manual", { cmd: fleet?.manual_restart || "kirocrew restart" }), /* @__PURE__ */ jsx("span", {
			className: "mt-2 block break-all select-text",
			"data-testid": "make-live-target-path",
			children: i18nT("pages.devFleetPage.make_live_runs_path", { path: w.path })
		})] }), undoing ? { confirmLabel: i18nT("pages.devFleetPage.undo_to_name", { name: w.name }) } : cancellingStage ? {
			confirmLabel: i18nT("pages.devFleetPage.cancel_staged_cutover"),
			cancelLabel: i18nT("pages.devFleetPage.keep_cutover")
		} : { confirmLabel: i18nT("pages.devFleetPage.make_live") })) return;
		setFlag(w.name + ":makelive", true);
		try {
			const r = await postHost(CUTOVER_PATH, cancellingStage && stagedWorktree?.path ? {
				path: w.path,
				expected_staged: stagedWorktree.path
			} : undoing ? {
				path: w.path,
				undo: true
			} : { path: w.path });
			if (!r?.ok && r?.code && ELSEWHERE_CODES.has(r.code)) {
				notify(codeSentence(r.code) || reasonSummary(r.error), { type: "info" });
				setFlag(w.name + ":makelive", false);
				invalidateFleet();
				return;
			}
			if (!r?.ok) {
				const msg = r?.error || i18nT(undoing ? "pages.devFleetPage.undo_make_live_failed" : "pages.devFleetPage.make_live_failed");
				notify(msg, { type: "error" });
				setGatewayError(msg);
				setFlag(w.name + ":makelive", false);
				return;
			}
			setRestoreStaged(false);
			if (r.cancelled) {
				if (r.notice) notify(r.notice, { type: "info" });
				setFlag(w.name + ":makelive", false);
				invalidateFleet();
				return;
			}
			if (r.staged_only) {
				if (r.notice) notify(r.notice, { type: "info" });
				setFlag(w.name + ":makelive", false);
				invalidateFleet();
				return;
			}
			setRestarting(true);
			await awaitGatewayBack(r.start_id ?? null);
			setFlag(w.name + ":makelive", false);
		} catch (e) {
			const msg = `${i18nT(undoing ? "pages.devFleetPage.undo_make_live_failed" : "pages.devFleetPage.make_live_failed")}: ${e?.message || String(e)}`;
			notify(msg, { type: "error" });
			setGatewayError(msg);
			setRestarting(false);
			setFlag(w.name + ":makelive", false);
		}
	}
	const restoreFailure = (error) => {
		const failed = i18nT("pages.devFleetPage.restore_installed_build_failed");
		return error ? `${failed}: ${error}` : failed;
	};
	async function restoreInstalled() {
		let canRestart = false;
		let clearOnly = false;
		try {
			const plan = await postHost(RESTORE_PATH, { dry_run: true });
			if (!plan?.ok) {
				const msg = restoreFailure(plan?.error);
				notify(msg, { type: "error" });
				setGatewayError(msg);
				return;
			}
			canRestart = plan.plan?.restart === "service";
			clearOnly = plan.plan?.restart === "none";
		} catch (e) {
			const msg = `${i18nT("pages.devFleetPage.restore_installed_build_failed")}: ${e?.message || String(e)}`;
			notify(msg, { type: "error" });
			setGatewayError(msg);
			return;
		}
		const label = i18nT(canRestart || clearOnly ? "pages.devFleetPage.restore_installed_build" : "pages.devFleetPage.restore_installed_build_stop_worktree");
		if (!await askConfirm(label, canRestart ? i18nT("pages.devFleetPage.restore_installed_build_confirm_restart") : clearOnly ? i18nT("pages.devFleetPage.restore_installed_build_confirm_clear") : i18nT("pages.devFleetPage.restore_installed_build_confirm_manual", { cmd: fleet?.manual_restart || "kirocrew restart" }), { confirmLabel: label })) return;
		const flag = "restore-installed:makelive";
		setFlag(flag, true);
		setGatewayError(null);
		try {
			const r = await postHost(RESTORE_PATH, {});
			if (!r?.ok) {
				const msg = restoreFailure(r?.error);
				notify(msg, { type: "error" });
				setGatewayError(msg);
				setFlag(flag, false);
				return;
			}
			if (r.cleared_only) {
				if (r.notice) notify(r.notice, { type: "success" });
				setFlag(flag, false);
				invalidateFleet();
				return;
			}
			if (r.staged_only) {
				setRestoreDismissed(false);
				setRestoreRestartCmd(r.manual_restart ?? null);
				setRestoreNotice(r.notice || null);
				setRestoreStaged(true);
				setFlag(flag, false);
				invalidateFleet();
				return;
			}
			setRestarting(true);
			await awaitGatewayBack(r.start_id ?? null);
			setFlag(flag, false);
		} catch (e) {
			const msg = `${i18nT("pages.devFleetPage.restore_installed_build_failed")}: ${e?.message || String(e)}`;
			notify(msg, { type: "error" });
			setGatewayError(msg);
			setRestarting(false);
			setFlag(flag, false);
		}
	}
	async function loadPodLogs(name) {
		setPodLogsLoading((l) => ({
			...l,
			[name]: true
		}));
		try {
			const host = remoteHostId();
			if (host) {
				const text = await fetchRemotePodLogs(host, name);
				setPodLogs((l) => ({
					...l,
					[name]: text || i18nT("pages.devFleetPage.logs_empty")
				}));
				return;
			}
			const r = await get("/pod/logs?name=" + encodeURIComponent(name) + "&n=100");
			if (r?.ok) setPodLogs((l) => ({
				...l,
				[name]: r.logs || i18nT("pages.devFleetPage.logs_empty")
			}));
			else notify(r?.error || i18nT("pages.devFleetPage.failed_to_load_logs"), { type: "error" });
		} catch (e) {
			notify(e?.message || String(e), { type: "error" });
		} finally {
			setPodLogsLoading((l) => ({
				...l,
				[name]: false
			}));
		}
	}
	const now = Date.now();
	const wts = (fleet?.worktrees || []).map((w) => {
		const a = acted[w.name];
		if (!a || w.is_main || now - a.at > ACT_HOLD_MS || !!w.running === a.running) return w;
		return a.running ? {
			...w,
			running: true,
			health: w.health || 200,
			port: w.port ?? a.port
		} : {
			...w,
			running: false
		};
	});
	const undoTarget = fleet?.undo_target?.path ? fleet.undo_target : null;
	const undoCurrent = undoTarget ? wts.find((w) => w.is_live && w.path) || null : null;
	const undoKey = undoCurrent && undoTarget ? JSON.stringify([undoCurrent.path, undoTarget.path]) : null;
	const showUndoBanner = !!undoKey && dismissedUndoKey !== undoKey;
	useEffect(() => {
		if (dismissedUndoKey == null || !fleet || fleetError || fleet.error) return;
		if (undoTarget && !undoCurrent) return;
		if (undoKey !== dismissedUndoKey) {
			setDismissedUndoKey(null);
			persistDismissedUndoKey(null);
		}
	}, [
		dismissedUndoKey,
		fleet,
		fleetError,
		undoKey,
		undoTarget,
		undoCurrent
	]);
	const error = fleetError ? fleetError.message : fleet?.error || null;
	const podsAvailable = fleet?.pods_available !== false;
	const podsReason = fleet?.pods_unavailable_reason || null;
	const gatewayReason = fleet?.gateway_service_active === false ? fleet?.gateway_service_reason || null : null;
	const servingReason = fleet?.serving_install_reason || null;
	const isDiscoveryError = !fleetError && !!fleet?.error;
	const needsSetup = !fleetError && !!fleet?.needs_setup;
	const noFleet = needsSetup || isDiscoveryError || !!fleetError;
	const ql = q.trim().toLowerCase();
	const matchesRow = (w) => !ql || (w.name + " " + (w.branch || "")).toLowerCase().includes(ql);
	const mainRow = wts.find((w) => w.is_main);
	const legacyAll = wts.filter((w) => !w.is_main && w.legacy);
	const others = sortRows(wts.filter((w) => !w.is_main && matchesRow(w) && (showLegacy || !w.legacy)), sortBy, compareText);
	const hostList = hostsState?.available ? hostsQueryError ? hostsState.hosts.map((h) => h.kind === "local" ? h : {
		...h,
		readFailed: true
	}) : hostsState.hosts : [];
	const localId = hostList.find((h) => h.kind === "local")?.id ?? "local";
	const remotes = hostList.filter((h) => h.kind !== "local" && !offRail.includes(h.id)).map((h) => forgetAt[h.id] ? {
		...h,
		forgetAllowedAt: forgetAt[h.id]
	} : h).map((h) => h.podNames.length && h.podNames.every((n) => podRead[(h.jobId || h.id) + "/" + n]?.failed) ? {
		...h,
		unreachable: true
	} : h);
	const selectedRemote = selectedHost && selectedHost !== localId ? remotes.find((h) => h.id === selectedHost) ?? null : null;
	const lostHost = !!selectedHost && selectedHost !== localId && !selectedRemote;
	const hostId = selectedRemote?.id ?? localId;
	const localPods = wts.filter((w) => !w.is_main && w.running && podIsOnHost(w, localId, localId)).length;
	const remoteNames = new Set(remotePodNames);
	const stageCounts = countStages(wts.filter((w) => !w.is_main && (showLegacy || !w.legacy)), selectedRemote ? remoteNames : null);
	const notEnforced = limitsNotEnforced(fleet?.pod_backend);
	const podsUnreadable = podsAvailable ? fleet?.pods_unreadable || null : null;
	const unceiled = (w) => notEnforced && w.pod_resources ? {
		...w,
		pod_resources: {
			...w.pod_resources,
			mem_max: null
		}
	} : w;
	const readKeep = selectedRemote && hostsState?.available ? hostsState.providers.find((p) => p.id === selectedRemote.providerId)?.statusCacheSecs ?? 0 : 0;
	const pods = selectedRemote ? others.filter((w) => remoteNames.has(w.name)).map((w) => ({
		...remoteRow(w, remotePods[w.name], selectedRemote.name, openLinks[linkKey(selectedRemote.jobId || selectedRemote.id, w.name)] ?? 0, remoteShipped[linkKey(selectedRemote.jobId || selectedRemote.id, w.name)], remotePodUnread[w.name], selectedRemote.removing, hostsState?.available ? hostsState.limits?.hasSavedPodKey === true : false),
		remote_read_keep: readKeep || void 0
	})) : others.filter((w) => w.running && podIsOnHost(w, hostId, localId)).map(unceiled);
	const localName = hostList.find((h) => h.kind === "local")?.name ?? "";
	const elsewhere = (w) => {
		const on = remotes.filter((h) => h.id !== hostId && h.podNames.includes(w.name)).map((h) => {
			const r = podRead[(h.jobId || h.id) + "/" + w.name];
			return {
				host: h.name,
				phase: podPhaseWord(r?.data, !!r?.failed)
			};
		});
		if (selectedRemote && w.running && podIsOnHost(w, localId, localId)) on.unshift({
			host: localName || i18nT("pages.devFleetPage.this_computer"),
			phase: "running"
		});
		return on.length ? on : void 0;
	};
	const branches = (selectedRemote ? others.filter((w) => !remoteNames.has(w.name)).map((w) => ({
		...w,
		running: false,
		port: void 0,
		health: void 0,
		pod_resources: void 0
	})) : others.filter((w) => !pods.some((p) => p.name === w.name))).map((w) => {
		const on = elsewhere(others.find((o) => o.name === w.name) ?? w);
		return on ? {
			...w,
			runs_elsewhere: on
		} : w;
	});
	const remoteReady = !selectedRemote || hostTakesPods(selectedRemote);
	const remoteProv = {};
	for (const [podName, s] of Object.entries(remotePods)) {
		if (!s || remoteDismissed[podName]) continue;
		const started = remoteStartedRef.current[podName] ?? (remoteStartedRef.current[podName] = Date.now());
		const mins = fmtNumber$1(Math.floor(s.phaseSecs / 60));
		if (s.failed) {
			const why = remoteFailureReason(s);
			remoteProv[podName] = {
				status: "failed",
				failed: true,
				exit: null,
				title: i18nT("pages.devFleetPage.remote_failed"),
				lines: why.details.split("\n"),
				reason: why,
				startedAt: started,
				gone: !!s.gone
			};
		} else if (s.stuck) remoteProv[podName] = {
			status: "failed",
			failed: true,
			stuck: true,
			exit: null,
			title: i18nT("pages.devFleetPage.remote_stuck_title"),
			lines: [i18nT(s.stuckReason === "job_not_running" ? "pages.devFleetPage.remote_stuck_job" : "pages.devFleetPage.remote_stuck_phase", {
				phase: s.phase,
				n: mins
			})],
			startedAt: started
		};
		else if (s.inFlight) remoteProv[podName] = {
			status: "running",
			lines: [i18nT("pages.devFleetPage.remote_phase", {
				phase: s.phase,
				host: selectedRemote?.name ?? ""
			})],
			startedAt: started
		};
	}
	const errMessage = (e) => e ? e instanceof Error ? e.message : String(e) : null;
	const hostsQueryMessage = errMessage(hostsQueryError);
	const hostsError = hostsQueryMessage || (hostsState?.available && hostsState.unavailable && hostsState.unavailable.code !== "hosts_need_newer_kiro_crew" ? hostsState.unavailable.error : null);
	const signInError = errMessage(signInQueryError);
	async function removeHost$1(h) {
		if (h.removal === "detach") {
			await detachAttached(h);
			return;
		}
		if (h.createdNothing) {
			setOffRail((l) => [...l, h.id]);
			try {
				await removeHost(h.jobId || h.id, i18nT("pages.devFleetPage.remove_host_failed"));
			} catch (e) {
				setOffRail((l) => l.filter((id) => id !== h.id));
				notify(e?.message || String(e), { type: "error" });
			}
			queryClient.invalidateQueries({ queryKey: appQueryKey("hosts") });
			return;
		}
		if (!await askConfirm(i18nT("pages.devFleetPage.remove_name", { name: h.name }), i18nT("pages.devFleetPage.remove_host_desc"), {
			confirmLabel: i18nT("pages.devFleetPage.remove_host"),
			danger: true
		})) return;
		setFlag("host:" + h.id, true);
		try {
			await removeHost(h.jobId || h.id, i18nT("pages.devFleetPage.remove_host_failed"));
			notify(i18nT("pages.devFleetPage.host_removing", { name: h.name }), { type: "success" });
			queryClient.invalidateQueries({ queryKey: appQueryKey("hosts") });
		} catch (e) {
			notify(e?.message || String(e), { type: "error" });
		} finally {
			setFlag("host:" + h.id, false);
		}
	}
	/** Detach a machine the owner attached: it and its files stay; one box also deletes the host pods folder. */
	async function detachAttached(h) {
		const clean = { on: false };
		if (!await askConfirm(i18nT("pages.devFleetPage.detach_host_name", { name: h.name }), /* @__PURE__ */ jsxs("span", {
			"data-testid": "fleet-detach-confirm",
			children: [
				/* @__PURE__ */ jsx("span", {
					style: { display: "block" },
					children: i18nT("pages.devFleetPage.detach_keeps")
				}),
				h.podNames.length ? /* @__PURE__ */ jsx("span", {
					style: { display: "block" },
					"data-testid": "fleet-detach-stops-pods",
					children: i18nT("pages.devFleetPage.detach_stops_pods", { count: h.podNames.length })
				}) : null,
				/* @__PURE__ */ jsxs("label", {
					style: {
						display: "flex",
						alignItems: "center",
						gap: 6,
						marginTop: 8
					},
					children: [/* @__PURE__ */ jsx("input", {
						type: "checkbox",
						onChange: (e) => {
							clean.on = e.target.checked;
						},
						"data-testid": "fleet-detach-clean"
					}), i18nT("pages.devFleetPage.also_delete_pods_folder")]
				})
			]
		}), { confirmLabel: i18nT("pages.devFleetPage.detach") })) return;
		setFlag("host:" + h.id, true);
		const r = await detachHost(h.jobId || h.id, clean.on);
		setFlag("host:" + h.id, false);
		if (r.ok) notify([i18nT("pages.devFleetPage.host_detached", { name: h.name }), r.leftBehind].filter(Boolean).join(". "), { type: "success" });
		else notify(r.code === "not_this_app" ? i18nT("pages.devFleetPage.host_other_app") : r.error || r.code, { type: "error" });
		queryClient.invalidateQueries({ queryKey: appQueryKey("hosts") });
	}
	/** The owner forgets a host whose removal keeps failing; the names left in the cloud stay on the rail. */
	async function forgetHost$1(h) {
		const left = mayRemainText(h.mayRemain);
		const desc = h.bills || left ? /* @__PURE__ */ jsxs(Fragment, { children: [h.bills ? i18nT("pages.devFleetPage.host_may_remain") : null, left ? /* @__PURE__ */ jsx("span", {
			className: "dfl-details-pre",
			style: {
				display: "block",
				whiteSpace: "pre-wrap",
				marginTop: 6
			},
			"data-testid": "fleet-forget-may-remain",
			children: left
		}) : null] }) : "";
		if (!await askConfirm(i18nT("pages.devFleetPage.host_forget"), desc, {
			confirmLabel: i18nT("pages.devFleetPage.host_forget"),
			danger: true
		})) return;
		setFlag("host:" + h.id, true);
		const r = await forgetHost(h.jobId || h.id);
		setFlag("host:" + h.id, false);
		if (r.ok) {
			setOffRail((l) => [...l, h.id]);
			setForgotten({
				name: h.name,
				mayRemain: r.mayRemain.length ? r.mayRemain : h.mayRemain,
				bills: h.bills
			});
		} else {
			if (r.forgetAllowedAt) setForgetAt((m) => ({
				...m,
				[h.id]: r.forgetAllowedAt
			}));
			notify(r.error || i18nT("pages.devFleetPage.host_not_forgotten"), { type: "error" });
		}
		queryClient.invalidateQueries({ queryKey: appQueryKey("hosts") });
	}
	const hostBusy = Object.fromEntries(Object.entries(busy).filter(([k]) => k.startsWith("host:")).map(([k, v]) => [k.slice(5), v]));
	/** Remove from a row whose detail is not loaded yet: the confirm text depends
	*  on what the detail says (shipped, empty, untracked scratch). */
	async function removeByName(w) {
		let dd = detail[w.name];
		if (!dd || dd.error) try {
			dd = await get("/worktree?name=" + encodeURIComponent(w.name));
			setDetail((d) => ({
				...d,
				[w.name]: dd
			}));
		} catch (e) {
			notify(e?.message || String(e), { type: "error" });
			return;
		}
		await removeWorktree(w.name, {
			...w,
			...dd
		});
	}
	const diskGb = disk?.total_mb != null ? fmtUnit(disk.total_mb / 1024, "gigabyte", { maximumFractionDigits: 0 }) : "…";
	const standingNotes = {
		servingReason,
		podsUnavailable: !podsAvailable,
		podsReason,
		gatewayReason,
		inferredRepo: !noFleet && fleet?.main_repo_inferred && fleet.main_repo ? fleet.main_repo : null,
		onChooseRepo: () => setCheckoutOpen(true)
	};
	const noteCount = standingNoteCount(standingNotes);
	const notesOpen = notesOpenPref ?? !!servingReason;
	const NOTES_ID = "dfl-standing-notes";
	const listCtx = {
		podSignInMode: signInState?.available ? signInState.mode : void 0,
		fleet,
		busy,
		prov,
		provLogOpen,
		expanded,
		detail,
		detailLoading,
		podLogs,
		podLogsLoading,
		syncRun,
		syncLogOpen,
		setSyncLogOpen,
		dismissSync,
		dismissProv,
		toggleProvLog,
		rebaseResult,
		dismissRebaseResult,
		gatewayMutating,
		liveStateUnknown,
		stagedWorktree,
		liveWorktree,
		podsAvailable,
		act,
		launchQa,
		provision,
		syncMain,
		rebaseWorktree,
		restartGateway,
		makeLive,
		toggleExpand,
		removeByName,
		removeWorktree,
		loadPodLogs,
		relTime,
		restorePending,
		changeCheckout: () => setCheckoutOpen(true),
		fetchBases,
		setFetchBasesOn
	};
	const hostCtx = {
		...listCtx,
		onHost: selectedRemote?.name,
		podsAvailable: remoteReady,
		hostNoPods: selectedRemote?.podsRefusal || ""
	};
	const hasToolbar = !!fleet && !needsSetup && !error && wts.length > 0;
	let body;
	if (loading && !fleet) body = /* @__PURE__ */ jsx(ContentSkeleton, { rows: 5 });
	else if (needsSetup) body = /* @__PURE__ */ jsxs("div", {
		role: "region",
		"aria-labelledby": "devfleet-setup-title",
		"data-testid": "devfleet-needs-setup",
		style: {
			marginTop: 14,
			padding: 24,
			borderRadius: 8,
			border: "1px solid var(--border)",
			background: "var(--card)"
		},
		children: [/* @__PURE__ */ jsx("h2", {
			id: "devfleet-setup-title",
			style: {
				margin: 0,
				fontWeight: 600,
				fontSize: 15
			},
			children: i18nT("pages.devFleetPage.no_checkout_found")
		}), /* @__PURE__ */ jsx("div", {
			style: { marginTop: 10 },
			children: /* @__PURE__ */ jsx(Btn, {
				primary: true,
				onClick: () => setCheckoutOpen(true),
				"data-testid": "devfleet-setup-choose",
				children: i18nT("pages.devFleetPage.checkout_set_label")
			})
		})]
	});
	else if (error) {
		const statusErrText = appStatusError instanceof Error ? appStatusError.message : appStatusError ? String(appStatusError) : "";
		const exhausted = statusErrText ? null : restartExhaustedNotice(i18nT("apps.devFleet.manifest.display_name"), devFleetAppStatus);
		const backendMessage = statusErrText ? `${error} (${statusErrText})` : error;
		body = /* @__PURE__ */ jsx("div", {
			style: { marginTop: 14 },
			children: isDiscoveryError ? /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsx(ErrorNotice, {
				title: i18nT("pages.devFleetPage.discovery_error"),
				message: error,
				askAgent: true,
				testId: "fleet-discovery-error"
			}), /* @__PURE__ */ jsx("div", {
				style: { marginTop: 8 },
				children: /* @__PURE__ */ jsx(Btn, {
					onClick: () => setCheckoutOpen(true),
					"aria-haspopup": "dialog",
					"data-testid": "fleet-discovery-change",
					children: i18nT("pages.devFleetPage.change")
				})
			})] }) : exhausted ? /* @__PURE__ */ jsx(ErrorNotice, {
				title: exhausted.title,
				message: exhausted.message,
				askAgent: true,
				testId: "fleet-backend-restart-exhausted"
			}) : /* @__PURE__ */ jsx(ErrorNotice, {
				title: i18nT("pages.devFleetPage.backend_unavailable"),
				message: backendMessage,
				askAgent: true,
				testId: "fleet-backend-error"
			})
		});
	} else if (!wts.length) body = /* @__PURE__ */ jsx(EmptyState, {
		icon: /* @__PURE__ */ jsx(Server, {
			size: 28,
			className: "lucide-inline"
		}),
		title: i18nT("pages.devFleetPage.no_worktrees_found"),
		subtitle: i18nT("pages.devFleetPage.nothing_under_the_worktrees_root_yet")
	});
	else body = /* @__PURE__ */ jsxs(Fragment, { children: [
		checkoutConflict ? /* @__PURE__ */ jsxs("div", {
			className: "dfl-note",
			role: "alert",
			style: { marginTop: 12 },
			"data-testid": "fleet-checkout-conflict",
			children: [/* @__PURE__ */ jsx(ReasonText, {
				text: checkoutConflict.error,
				testId: "fleet-checkout-conflict-reason"
			}), /* @__PURE__ */ jsx(Btn, {
				onClick: () => setCheckoutConflict(null),
				children: i18nT("pages.devFleetPage.dismiss")
			})]
		}) : null,
		fleet?.live_state_known === false && /* @__PURE__ */ jsx("div", {
			style: { marginTop: 12 },
			children: /* @__PURE__ */ jsx(ErrorNotice, {
				title: i18nT("pages.devFleetPage.live_state_unknown"),
				message: i18nT("pages.devFleetPage.live_state_unknown_help"),
				askAgent: true,
				actionPlacement: "below",
				testId: "fleet-live-state-unknown"
			})
		}),
		/* @__PURE__ */ jsxs("div", {
			className: "dfl-two",
			children: [/* @__PURE__ */ jsx(DevFleetHostRail, {
				localId,
				localPods: podsUnreadable ? null : localPods,
				remotes,
				hostsError,
				selected: lostHost && selectedHost ? selectedHost : hostId,
				onSelect: (id) => setSelectedHost(id === localId ? null : id),
				onAddHost: () => setAddHostOpen(true),
				onRemoveHost: (h) => {
					removeHost$1(h);
				},
				removing: hostBusy,
				signIn: signInState,
				onSignIn: () => setSignInOpen(true),
				maxPodsPerHost,
				onSignInChanged: () => {
					queryClient.invalidateQueries({ queryKey: appQueryKey("hosts") });
				},
				onForgetHost: (h) => {
					forgetHost$1(h);
				},
				forgotten,
				onDismissForgotten: () => setForgotten(null)
			}), /* @__PURE__ */ jsxs("div", {
				style: { minWidth: 0 },
				children: [
					/* @__PURE__ */ jsx(DevFleetToolbar, {
						q,
						setQ,
						sortBy,
						setSortBy,
						total: wts.length,
						shown: others.length,
						pruneBusy: !!busy["__prune"],
						pruneShipped,
						loading,
						invalidateAll: () => {
							invalidateAll();
							setMovedReads((n) => n + 1);
						},
						onNewPod: (p) => setPicker(p ?? {}),
						stageCounts,
						diskGb,
						diskFailed,
						fleet,
						noteCount,
						notesOpen,
						notesId: NOTES_ID,
						toggleNotes: () => setNotesOpenPref(!notesOpen)
					}),
					notesOpen ? /* @__PURE__ */ jsx(DevFleetStandingNotes, {
						notes: standingNotes,
						id: NOTES_ID
					}) : null,
					/* @__PURE__ */ jsx(DevFleetMainStrip, {
						w: mainRow,
						c: listCtx
					}),
					/* @__PURE__ */ jsx(MovedSourcesStrip, {
						refresh: movedReads,
						onPull: (m) => setPicker({
							source: m.source,
							stopAfter: "start",
							autoStart: true
						})
					}),
					/* @__PURE__ */ jsx(DevFleetRowLists, {
						pods: lostHost ? [] : pods,
						branches: lostHost ? [] : branches,
						hostLabel: selectedRemote ? selectedRemote.name : null,
						podsCtx: selectedRemote ? {
							...hostCtx,
							prov: {
								...listCtx.prov,
								...remoteProv
							},
							dismissProv: async (n) => {
								if (n in remoteProv) setRemoteDismissed((d) => ({
									...d,
									[n]: true
								}));
								else await listCtx.dismissProv(n);
							},
							closeRemoteLink: (n) => {
								closeLink(n);
							}
						} : void 0,
						branchesCtx: selectedRemote ? hostCtx : podsUnreadable ? {
							...listCtx,
							podsAvailable: false,
							stateUnknown: true
						} : void 0,
						note: lostHost ? i18nT("pages.devFleetPage.host_not_listed") : selectedRemote && !remoteReady ? i18nT(selectedRemote.removing ? selectedRemote.removalFailures > 0 ? "pages.devFleetPage.host_removal_failed_note" : "pages.devFleetPage.host_removing_note" : selectedRemote.status === "failed" ? "pages.devFleetPage.host_failed_note" : "pages.devFleetPage.host_not_ready_note", { host: selectedRemote.name }) : null,
						podsNote: !selectedRemote && notEnforced && podsAvailable ? i18nT("pages.devFleetPage.pods_limits_not_enforced") : null,
						podsError: !selectedRemote && podsUnreadable ? podsUnreadable : null,
						onNewPod: () => setPicker({}),
						filtered: !!ql,
						legacyCount: legacyAll.length,
						showLegacy,
						toggleLegacy: () => setShowLegacy((v) => !v),
						c: listCtx
					})
				]
			})]
		})
	] });
	const confirmDialog = /* @__PURE__ */ jsx(Modal, {
		open: !!confirmReq,
		onClose: () => settleConfirm(false),
		title: confirmReq?.title ?? "",
		maxWidth: confirmReq?.width || 400,
		footer: /* @__PURE__ */ jsxs(Fragment, { children: [/* @__PURE__ */ jsx(Btn, {
			onClick: () => settleConfirm(false),
			children: confirmReq?.cancelLabel || i18nT("pages.devFleetPage.cancel")
		}), /* @__PURE__ */ jsx(Btn, {
			primary: !confirmReq?.danger,
			danger: !!confirmReq?.danger,
			onClick: () => settleConfirm(true),
			children: confirmReq?.confirmLabel || i18nT("pages.devFleetPage.confirm")
		})] }),
		children: /* @__PURE__ */ jsx("p", {
			className: "text-sm text-muted m-0",
			children: confirmReq?.desc
		})
	});
	return /* @__PURE__ */ jsxs(Fragment, { children: [
		/* @__PURE__ */ jsx("style", { children: DEV_FLEET_CSS }),
		confirmDialog,
		/* @__PURE__ */ jsx(ToastHost, {}),
		pruneDialog && /* @__PURE__ */ jsx(DevFleetPruneReview, {
			fleet,
			pruneDialog,
			setPruneDialog,
			pruneSelected,
			setPruneSelected,
			pruneForceSelected,
			setPruneForceSelected,
			askConfirm,
			pruneExecute
		}),
		pruneProgress && /* @__PURE__ */ jsx(DevFleetPruneProgress, {
			pruneProgress,
			setPruneProgress
		}),
		checkoutOpen && /* @__PURE__ */ jsx(CheckoutDialog, {
			open: true,
			onClose: () => setCheckoutOpen(false),
			onChosen: (current) => {
				setShownCheckout(current);
				setCheckoutConflict(null);
				queryClient.invalidateQueries();
			}
		}),
		addHostOpen && /* @__PURE__ */ jsx(AddHostDialog, {
			open: true,
			onClose: () => setAddHostOpen(false),
			hosts: hostsState,
			hostsError: hostsQueryMessage,
			onLaunched: (hostId) => {
				setOffRail((l) => [...l, hostId]);
				queryClient.invalidateQueries({ queryKey: appQueryKey("hosts") });
			},
			onAdded: (hostId, attached) => {
				setOffRail((l) => l.filter((id) => id !== hostId));
				if (!attached) notify(i18nT("pages.devFleetPage.host_launch_started"), { type: "success" });
				else if (attached.canRunPods) notify(i18nT("pages.devFleetPage.host_attached"), { type: "success" });
				else notify(i18nT("pages.devFleetPage.host_attached_no_pods"), { type: "error" });
				if (hostId) setLaunchedHere((l) => [...l, hostId]);
				queryClient.invalidateQueries({ queryKey: appQueryKey("hosts") });
			},
			onProfileRegistered: (name) => {
				notify(i18nT("pages.devFleetPage.profile_registered", { name }), { type: "success" });
				queryClient.invalidateQueries({ queryKey: appQueryKey("hosts") });
			}
		}),
		picker && /* @__PURE__ */ jsx(SourcePickerDialog, {
			open: true,
			onClose: () => setPicker(null),
			preset: picker,
			host: selectedRemote ? selectedRemote.jobId || selectedRemote.id : null,
			hostLabel: selectedRemote ? selectedRemote.name : i18nT("pages.devFleetPage.this_computer"),
			onEnded: (j) => {
				notify(j.status === "done" ? i18nT("pages.devFleetPage.source_ended_ok", { name: j.name || j.source }) : codeSentence(j.code) || j.error || i18nT("pages.devFleetPage.source_start_failed"), { type: j.status === "done" ? "success" : "error" });
				invalidateAll();
				if (selectedRemote) queryClient.invalidateQueries({ queryKey: appQueryKey("hosts") });
				setMovedReads((n) => n + 1);
			}
		}),
		signInOpen && /* @__PURE__ */ jsx(PodSignInDialog, {
			open: true,
			onClose: () => setSignInOpen(false),
			signIn: signInState,
			signInError,
			onRecheck: () => {
				queryClient.invalidateQueries({ queryKey: appQueryKey("sign-in") });
			},
			onSaved: (what) => {
				notify(i18nT(what === "key_removed" ? "pages.devFleetPage.api_key_removed" : "pages.devFleetPage.sign_in_saved"), { type: "success" });
				queryClient.invalidateQueries({ queryKey: appQueryKey("sign-in") });
			}
		}),
		restarting && /* @__PURE__ */ jsxs("div", {
			role: "alert",
			"aria-busy": "true",
			style: {
				position: "fixed",
				inset: 0,
				zIndex: 9999,
				display: "flex",
				flexDirection: "column",
				alignItems: "center",
				justifyContent: "center",
				background: "var(--bg)",
				color: "var(--text)"
			},
			children: [
				/* @__PURE__ */ jsx(LoaderCircle, {
					size: 32,
					className: "lucide-inline animate-spin"
				}),
				/* @__PURE__ */ jsx("p", {
					style: {
						marginTop: 16,
						fontSize: 16,
						fontWeight: 600
					},
					children: i18nT("pages.devFleetPage.restarting_reconnecting")
				}),
				/* @__PURE__ */ jsx("p", {
					style: {
						fontSize: 12,
						color: "var(--muted)"
					},
					children: i18nT("pages.devFleetPage.waiting_for_the_new_gateway_process_the_page_rel")
				})
			]
		}),
		/* @__PURE__ */ jsx("div", {
			className: "flex flex-1 min-h-0 overflow-hidden",
			children: /* @__PURE__ */ jsxs("div", {
				className: "flex-1 min-w-0 flex flex-col min-h-0",
				children: [/* @__PURE__ */ jsx(PageHeader, { title: i18nT("pages.devFleetPage.dev_fleet") }), /* @__PURE__ */ jsxs("div", {
					className: "dfl flex-1 overflow-y-auto px-4 md:px-6 pb-8 min-h-0",
					children: [
						/* @__PURE__ */ jsx(DevFleetPageNotices, {
							diskFailed,
							diskError,
							actionError,
							actionErrorRef,
							dismissActionError,
							gatewayError,
							setGatewayError,
							setDismissedUndoKey,
							gatewayMutating,
							makeLive,
							pinned: fleet?.live_target_pinned === true,
							restoreInstalled,
							restorePending,
							restoreDismissed,
							setRestoreDismissed,
							restartCmd: fleet?.manual_restart || restoreRestartCmd || "kirocrew restart",
							restoreNotice,
							undoTarget,
							undoCurrent,
							undoKey,
							showUndoBanner,
							noFleet
						}),
						!hasToolbar ? /* @__PURE__ */ jsx("div", {
							style: { marginTop: 4 },
							children: /* @__PURE__ */ jsx(DevFleetStandingNotes, {
								notes: standingNotes,
								id: NOTES_ID
							})
						}) : null,
						body
					]
				})]
			})
		})
	] });
}
// src/index.tsx
/**
* The bundle's entry: AppHost lazy-imports this module and renders its default
* export as the app's page.
*
* It binds the name the host installed this app under and the host's
* permission-scoped API client before any child renders, and
* subscribes to the host's language generation, which is what repaints the page on
* a language switch: `t` reads the active locale at call time, and this
* component's re-render reaches every child.
*/
function DevFleetApp() {
	bindAppName(useAppInfo()?.name);
	bindAppApi(useAppApi());
	useLanguageGeneration();
	return /* @__PURE__ */ jsx(DevFleetPage, {});
}
export { DevFleetApp as default };
