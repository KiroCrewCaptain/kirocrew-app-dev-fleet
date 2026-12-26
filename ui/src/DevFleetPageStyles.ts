/**
 * The page's layout rules: the hosts rail on the left, and on the right the
 * toolbar, the main checkout strip and the row lists. Colours come only from
 * the dashboard's theme variables, so light and dark both follow the host.
 *
 * Below 820px the rail moves above the lists; below 640px a row stacks its
 * name, its facts and its actions so nothing clips at 390px.
 */
const MONO = 'ui-monospace, SF Mono, Menlo, monospace'

export const DEV_FLEET_CSS = `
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
`
