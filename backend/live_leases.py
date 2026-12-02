"""The gateway-held registries of removal leases and pod starts: Kiro Crew's own.

The backend holds its removal leases on Kiro Crew's lease route
(``/api/gateway/live-target/removal-lease``, App Kit seam level 34), so the registry
those leases live in is the gateway's :mod:`kiro_crew.gateway_cutover.leases`, and the
cutover the page asks for (``POST /api/gateway/live-target/cutover``) refuses while
one is live. An agent's pod start runs in the gateway too (``agent_pod_api``), and
must see those leases and be seen by them (:func:`live.pod_start_reservation`). A
copy of the registry here would be a second one that neither the lease route nor the
cutover reads, so this path names the SAME module object instead: every import of it,
and every patch through ``live`` (the facade whose owner this module is), reaches the
registry the gateway's routes hold.
"""

import sys

from kiro_crew.gateway_cutover import leases as _gateway_leases

sys.modules[__name__] = _gateway_leases
