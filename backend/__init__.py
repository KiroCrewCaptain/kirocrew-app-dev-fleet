"""Dev Fleet, an app for Kiro Crew.

Two halves. The fleet backend (``server.py``, started by ``launch.py``) is a SPAWNED,
sandboxed process the gateway reverse-proxies at ``/apps/dev-fleet/api/``. Two route
families run in the GATEWAY process instead, both installed through
``backend.hooks.routes`` (``gateway_hooks.register_routes``):

* ``agent_pod_api.py`` -- the AGENT-facing pod lifecycle routes.
* ``gateway_routes.py`` -- a pod's dashboard token and the release worktree, which
  need the gateway's own namespaces and so cannot run in the backend (see that module
  for why). The live-target cutover, its pointer state, the removal leases and the
  restart are Kiro Crew's own routes, which the page and the backend call.

``gateway_hooks.on_startup`` records an upgraded install's pod-trust checkout when the
app's hooks are wired.

This package ``__init__`` imports nothing: the gateway loads the hook module by file
path, and the backend process imports its modules by name.
"""
