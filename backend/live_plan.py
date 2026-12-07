"""What Dev Fleet tells the operator about the live gateway's service.

The operator-facing text for a service that cannot be driven, and the manual restart
command. Reached through ``live``, its facade.
"""

from __future__ import annotations

from .live_service import _LIVE_GATEWAY_LABEL, _live_gateway_unit


def _make_live_status_error(code: str) -> str:
    """Operator-facing message for a non-``ok`` service status.

    Every message names the concrete remedy: an unmanageable service is the one
    make-live failure a user cannot diagnose from the UI alone, and the macOS
    variants are only reachable on a host where the previous behaviour was to
    hide the control entirely. The systemd messages name the unit
    :func:`_live_gateway_unit` resolves, the one Dev Fleet asked about.
    """
    unit = _live_gateway_unit()
    return {
        "no_systemd": (
            "the gateway does not run as a systemd --user service, so Dev Fleet "
            "cannot restart it for you"
        ),
        "no_user_unit": (
            f"the live gateway is not running as the user service "
            f"{unit} — Dev Fleet cannot restart it for you (a "
            "`kirocrew service install` unit is its own manager's to restart)"
        ),
        "user_unit_inactive": (
            f"the user service {unit} exists but is not running, so "
            "this gateway is not it — restarting that unit would leave the "
            "gateway you are talking to untouched"
        ),
        "no_launchd": (
            "the gateway does not run as a launchd user agent, so Dev Fleet "
            "cannot restart it for you"
        ),
        "no_agent": (
            f"the live gateway is not running as the launchd agent "
            f"{_LIVE_GATEWAY_LABEL} — it was most likely started by the "
            "packaged app or from a terminal, so Dev Fleet cannot restart it "
            "for you"
        ),
        "agent_not_indirected": (
            f"the launchd agent {_LIVE_GATEWAY_LABEL} does not run through the "
            "live-gateway launcher, so Dev Fleet does not treat it as one it "
            "can safely bounce. Re-run `kirocrew service install` to refresh "
            "the agent definition"
        ),
        "agent_restart_contract_outdated": (
            f"the launchd agent {_LIVE_GATEWAY_LABEL} lacks the bounded graceful "
            "restart contract required by Dev Fleet. Re-run "
            "`kirocrew service install` to refresh the agent definition"
        ),
        "live_program_missing": (
            f"the launchd agent {_LIVE_GATEWAY_LABEL} is loaded but its "
            "live-gateway launcher is missing (deleted application-support "
            "directory?), so it has nothing to execute. Make live onto a "
            "worktree to rewrite it, or start a gateway from your source "
            "checkout — either restores the launcher without touching the "
            "agent definition, whereas kirocrew service install would rewrite "
            "the whole plist and discard any environment you added to it"
        ),
    }.get(code, f"the live gateway cannot be repointed ({code})")


def _manual_restart_command() -> str:
    """The command an operator runs to finish a staged cutover themselves.

    Always the service-aware ``kirocrew restart``: it resolves whatever manager
    owns the gateway (or a foreground process) at run time. Naming a specific
    ``systemctl`` invocation here would guess, and guessing wrong hands the
    operator a command that fails while the staged pointer stays unapplied — a
    Linux host with ``systemctl`` present may still be running the gateway from a
    terminal with no unit to bounce.
    """
    return "kirocrew restart"
