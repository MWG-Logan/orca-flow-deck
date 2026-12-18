// The deck's look: colours, the header, sections, chips, rows, the rail, a plate's page.
// d-html.ts adds the interactive parts (buttons, the composer, empty states) on top.
export const BASE_CSS = `
/* tokens */
*{box-sizing:border-box}
:root{
  --bg:#0f1012;--panel:#15161a;--panel2:#1a1c20;--panel3:#202227;--line:#24262b;--line2:#2e3036;
  --text:#e7e8eb;--dim:#a3a7b0;--mute:#6f737c;
  --you:#f2b544;--youbg:rgba(242,181,68,.09);
  --run:#4fd1a1;--runbg:rgba(79,209,161,.09);
  --team:#8aa4ff;--teambg:rgba(138,164,255,.09);
  --park:#7d828c;--crit:#f06a72;--critbg:rgba(240,106,114,.09);
  --blue:#6ea8ff;--violet:#b294ff;--ok:#4cc38a;
  --mono:"SF Mono",ui-monospace,Menlo,monospace;
  --r:10px;
}
html,body{margin:0;background:var(--bg);color:var(--text);font:13px/1.45 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration:none}
button{font:inherit;color:inherit;cursor:pointer}

/* --- deck header --- */
.top{display:flex;align-items:center;gap:16px;padding:12px 20px;border-bottom:1px solid var(--line);background:var(--panel)}
.brand{font-weight:650;font-size:15px;letter-spacing:-.01em}
.brand small{display:block;font-weight:400;font-size:11px;color:var(--mute);letter-spacing:0}
.stats{display:flex;gap:6px;margin-left:8px}
.stat{display:flex;align-items:baseline;gap:6px;border:1px solid var(--line2);border-radius:8px;padding:4px 10px;background:var(--panel2);font-size:12px;color:var(--dim)}
.stat b{font-size:14px;color:var(--text);font-variant-numeric:tabular-nums}
.stat.you b{color:var(--you)}.stat.run b{color:var(--run)}.stat.wait b{color:var(--team)}.stat.crit b{color:var(--crit)}
.grow{flex:1}
.btn{border:1px solid var(--line2);background:var(--panel2);border-radius:7px;padding:4px 11px;font-size:12px;font-weight:550;color:var(--text);white-space:nowrap;display:inline-flex;align-items:center;gap:6px}
.btn:hover{border-color:#3b3e45;background:var(--panel3)}
.btn.primary{background:var(--you);border-color:var(--you);color:#17130a}
.btn.go{background:var(--run);border-color:var(--run);color:#06140e}
.btn.blue{background:var(--blue);border-color:var(--blue);color:#07101f}
.btn.ghost{background:none;border-color:transparent;color:var(--dim)}
.btn.sm{padding:2px 8px;font-size:11.5px}
.kbd{font:11px var(--mono);color:var(--mute);border:1px solid var(--line2);border-radius:4px;padding:0 4px}
.src{font-size:11px;color:var(--mute)}
.src i{font-style:normal;color:var(--ok)}

/* --- sections --- */
.sec{background:var(--panel);border:1px solid var(--line);border-radius:var(--r)}
.sec-h{display:flex;align-items:center;gap:8px;padding:11px 14px 10px;border-bottom:1px solid var(--line)}
.sec-h h2{margin:0;font-size:11.5px;font-weight:650;text-transform:uppercase;letter-spacing:.08em;color:var(--dim)}
.sec-h .count{font:600 11px var(--mono);color:var(--mute);background:var(--panel3);border-radius:10px;padding:0 7px}
.sec-h .hint{font-size:11.5px;color:var(--mute);margin-left:auto}
.sec-b{padding:4px 0}
.sec.you{border-top:2px solid var(--you)}.sec.run{border-top:2px solid var(--run)}.sec.team{border-top:2px solid var(--team)}

/* --- chips --- */
.chip{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:600;line-height:18px;padding:0 7px;border-radius:5px;border:1px solid var(--line2);color:var(--dim);white-space:nowrap;background:var(--panel2)}
.chip .d{width:6px;height:6px;border-radius:50%;background:currentColor}
.chip.you{color:var(--you);border-color:rgba(242,181,68,.35);background:var(--youbg)}
.chip.run{color:var(--run);border-color:rgba(79,209,161,.35);background:var(--runbg)}
.chip.team{color:var(--team);border-color:rgba(138,164,255,.35);background:var(--teambg)}
.chip.park{color:var(--park)}
.chip.crit{color:var(--crit);border-color:rgba(240,106,114,.35);background:var(--critbg)}
.chip.plate{color:var(--dim);background:none;font-weight:550;max-width:190px;overflow:hidden;text-overflow:ellipsis}
.chip.plate::before{content:"";width:6px;height:6px;border-radius:2px;background:var(--pc,var(--park));flex:none}
.mono{font-family:var(--mono);font-size:11.5px}
/* PR pill: ref, checks dot, review word */
.pr{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;border:1px solid var(--line2);border-radius:6px;padding:1px 7px;background:var(--panel2);white-space:nowrap;color:var(--dim)}
.pr .ref{font-family:var(--mono);color:var(--text)}
.pr .ck{width:7px;height:7px;border-radius:50%}
.ck.g{background:var(--ok)}.ck.y{background:var(--you);box-shadow:0 0 0 2px rgba(242,181,68,.2)}.ck.r{background:var(--crit)}.ck.n{background:var(--park)}
.pr .rv{font-weight:600}
.rv.ok{color:var(--ok)}.rv.req{color:var(--you)}.rv.none{color:var(--mute)}.rv.draft{color:var(--park)}
/* key chip by status (a ticket, a PR) */
.jr{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;white-space:nowrap}
.jr .key{font-family:var(--mono);color:var(--text)}
.st{font-size:10.5px;font-weight:650;text-transform:uppercase;letter-spacing:.04em;border-radius:4px;padding:0 6px;line-height:17px}
.st.todo{background:#2a2c31;color:#a3a7b0}.st.prog{background:rgba(110,168,255,.16);color:var(--blue)}
.st.rev{background:rgba(178,148,255,.16);color:var(--violet)}.st.done{background:rgba(76,195,138,.15);color:var(--ok)}

/* --- needs-you rows: one primary action --- */
.ny{display:grid;grid-template-columns:4px 1fr auto;gap:0 12px;padding:10px 14px 10px 0;border-bottom:1px solid var(--line);align-items:center}
.ny:last-child{border-bottom:0}
.ny .bar{align-self:stretch;background:var(--you);border-radius:0 3px 3px 0;opacity:.85}
.ny .what{font-weight:600;font-size:13.5px;line-height:1.3}
.ny .what .verb{color:var(--you)}
.ny .why{color:var(--dim);font-size:12px;margin-top:3px;display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center}
.ny .why .sep{color:var(--line2)}
.ny .act{display:flex;flex-direction:column;align-items:flex-end;gap:5px}
.split{display:inline-flex}
.split .btn:first-child{border-top-right-radius:0;border-bottom-right-radius:0}
.split .btn.more{border-top-left-radius:0;border-bottom-left-radius:0;border-left:1px solid rgba(0,0,0,.25);padding:4px 7px}
.revmenu{grid-column:2 / -1;display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;margin-top:8px}
.revmenu .sep{color:var(--line2)}
.revmenu select{font:inherit;font-size:11.5px;background:var(--panel2);color:var(--text);border:1px solid var(--line2);border-radius:7px;padding:2px 6px}
.ny .age{font:11px var(--mono);color:var(--mute)}
.more-x{font-size:11.5px;color:var(--mute);padding:8px 14px;border-top:1px dashed var(--line2);display:flex;gap:8px;align-items:center}
.more-x b{color:var(--dim);font-weight:550}

/* --- activity feed --- */
.legend{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:10px 14px;border-bottom:1px solid var(--line)}
.legend .f{font-size:11.5px;border:1px solid var(--line2);border-radius:20px;padding:2px 10px;color:var(--dim);display:inline-flex;gap:6px;align-items:center;background:none}
.legend .f.on{border-color:var(--blue);color:var(--text);background:rgba(110,168,255,.08)}
.legend .f i{font-style:normal;font:10.5px var(--mono);color:var(--mute)}
.legend .f .sw{width:8px;height:8px;border-radius:2px}
.fgrp{font-size:10.5px;font-weight:650;letter-spacing:.08em;text-transform:uppercase;color:var(--mute);padding:10px 14px 4px}
.ev{display:grid;grid-template-columns:58px 18px 1fr auto;gap:0 10px;align-items:start;padding:6px 14px;border-left:2px solid transparent}
.ev:hover{background:var(--panel2)}
.ev .tm{font:11.5px var(--mono);color:var(--mute);text-align:right;padding-top:1px}
.ev .ic{width:18px;height:18px;border-radius:5px;display:grid;place-items:center;font-size:10px;font-weight:700;margin-top:0}
.ic{width:18px;height:18px;border-radius:5px;display:grid;place-items:center;font-size:10px;font-weight:700;align-self:start}
.ic.pr{background:rgba(178,148,255,.13);color:var(--violet)}
.ic.you{background:var(--youbg);color:var(--you)}.ic.bad{background:var(--critbg);color:var(--crit)}.ic.me{background:#24262b;color:var(--dim)}
.ev .tx{min-width:0;line-height:1.4}
.ev .tx b{font-weight:600}
.ev .tx .sub{display:block;color:var(--mute);font-size:11.5px;margin-top:1px}
.ev.dim .tx{color:var(--mute)}
.ev.needs{border-left-color:var(--you);background:linear-gradient(90deg,rgba(242,181,68,.05),transparent 40%)}
.ev .tag{display:flex;gap:6px;align-items:center}

/* --- plate rail --- */
.rail-g{font-size:10.5px;font-weight:650;letter-spacing:.08em;text-transform:uppercase;color:var(--mute);padding:12px 12px 4px;display:flex;gap:6px;align-items:center}
.rail-g .c{font:600 10.5px var(--mono);color:var(--mute)}
.pl{display:grid;grid-template-columns:8px 1fr auto;gap:0 9px;align-items:center;padding:6px 12px;border-radius:7px;margin:0 6px;cursor:pointer}
.pl:hover{background:var(--panel2)}
.pl.sel{background:var(--panel3);box-shadow:inset 2px 0 0 var(--you)}
.pl .dot{width:8px;height:8px;border-radius:50%}
.pl .nm{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12.5px;font-weight:550}
.pl .sub{grid-column:2/4;font-size:11px;color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pl .r{font:11px var(--mono);color:var(--mute)}
.pl.quiet .nm{color:var(--dim)}

/* --- plate detail --- */
.pd-h{display:flex;align-items:flex-start;gap:14px;padding:16px 18px;border-bottom:1px solid var(--line)}
.pd-h h3{margin:0;font-size:18px;font-weight:650;letter-spacing:-.01em}
.pd-h .line{color:var(--dim);margin-top:4px;font-size:12.5px}
.kv{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;font-size:12.5px}
.kv .k{color:var(--mute)}
.blk{padding:14px 18px;border-bottom:1px solid var(--line)}
.blk:last-child{border-bottom:0}
.blk-h{font-size:10.5px;font-weight:650;letter-spacing:.08em;text-transform:uppercase;color:var(--mute);margin-bottom:9px;display:flex;align-items:center;gap:8px}
.blk-h .hint{margin-left:auto;text-transform:none;letter-spacing:0;font-weight:400}
/* ticket tree */
.tree{font-size:12.5px}
.tn{display:grid;grid-template-columns:auto 1fr auto auto;gap:10px;align-items:center;padding:5px 0;position:relative}
.tn.l1{padding-left:20px}.tn.l2{padding-left:40px}
.tn.l1::before,.tn.l2::before{content:"";position:absolute;left:7px;top:-4px;height:17px;width:9px;border-left:1px solid var(--line2);border-bottom:1px solid var(--line2);border-bottom-left-radius:4px}
.tn.l2::before{left:27px}
.tn .ti{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--dim)}
.tn.ep .ti{color:var(--text);font-weight:600}
.tn .prs{display:flex;gap:4px}
.pbar{display:flex;height:6px;border-radius:3px;overflow:hidden;gap:2px;margin:2px 0 10px}
.pbar i{display:block;height:100%}
/* PR stack */
.stk{display:flex;flex-direction:column;gap:0;border:1px solid var(--line2);border-radius:8px;overflow:hidden}
.stk-r{display:grid;grid-template-columns:22px 1fr auto auto auto;gap:10px;align-items:center;padding:8px 12px;border-bottom:1px solid var(--line);font-size:12.5px;background:var(--panel2)}
.stk-r:last-child{border-bottom:0}
.stk-r .lvl{font:600 10.5px var(--mono);color:var(--mute)}
.stk-r .tt{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.stk-r .tt small{display:block;color:var(--mute);font-size:11px}
.cks{display:flex;gap:2px}.cks i{width:5px;height:12px;border-radius:1px;background:var(--ok)}.cks i.s{background:#34373e}.cks i.y{background:var(--you)}
/* timeline done / next */
.tl{position:relative;padding-left:16px}
.tl::before{content:"";position:absolute;left:4px;top:6px;bottom:6px;border-left:1px dashed var(--line2)}
.tl-i{position:relative;padding:3px 0 7px;font-size:12.5px;color:var(--dim)}
.tl-i::before{content:"";position:absolute;left:-15px;top:8px;width:7px;height:7px;border-radius:50%;background:var(--ok)}
.tl-i.nx::before{background:none;border:1.5px solid var(--you);width:5px;height:5px}
.tl-i.nx{color:var(--text)}
.tl-i .w{font:11px var(--mono);color:var(--mute);margin-right:6px}

/* --- misc --- */
.hr{height:1px;background:var(--line);margin:4px 0}
.small{font-size:11.5px;color:var(--mute)}
.clamp1{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.clamp2{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.D{display:grid;grid-template-columns:280px 1fr;min-height:1120px}
.D .rail{border-right:1px solid var(--line);background:var(--panel);padding-bottom:16px}
.D .main{padding:16px 18px;display:flex;flex-direction:column;gap:16px;min-width:0}
.search{margin:12px 12px 6px;border:1px solid var(--line2);border-radius:7px;padding:5px 9px;color:var(--mute);font-size:12px;display:flex;justify-content:space-between;background:var(--bg)}
.rfil{display:flex;gap:4px;padding:2px 12px 4px}
.rfil span{font-size:11px;border:1px solid var(--line2);border-radius:20px;padding:1px 8px;color:var(--dim);white-space:nowrap}
.rfil span.on{border-color:var(--blue);color:var(--text)}
.rfil span.stl{border-color:rgba(240,106,114,.45);color:var(--crit);background:var(--critbg)}
.rail-g{font-size:10.5px;font-weight:650;letter-spacing:.08em;text-transform:uppercase;color:var(--mute);padding:12px 14px 4px;display:flex;gap:6px;align-items:center}
.rail-g .c{font:600 10.5px var(--mono)}
.rp{display:grid;grid-template-columns:8px 1fr auto;gap:1px 9px;align-items:center;padding:6px 10px;border-radius:7px;margin:0 6px;cursor:pointer}
.rp:hover{background:var(--panel2)}
.rp.sel{background:var(--panel3);box-shadow:inset 2px 0 0 var(--you)}
.rp .dot{width:8px;height:8px;border-radius:50%}
.rp .nm{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12.5px;font-weight:560}
.rp .n{font:600 10.5px var(--mono);border-radius:8px;padding:0 6px;line-height:16px}
.rp .n.you{background:var(--you);color:#17130a}.rp .n.late{background:var(--critbg);color:var(--crit);border:1px solid rgba(240,106,114,.4)}.rp .n.mute{color:var(--mute)}
.rp .ln{grid-column:2/4;display:flex;align-items:center;gap:8px;min-width:0}
.rp .ln .s{font-size:11px;color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0}
.spark{display:flex;gap:0;align-items:flex-end;height:12px;flex:none;border-bottom:1px solid #2a2c31}
.spark i{width:2px;background:transparent;height:0}
.spark i.h1{height:5px;background:rgba(79,209,161,.55)}.spark i.h2{height:8px;background:var(--run)}.spark i.h3{height:12px;background:var(--run)}
.li{display:grid;grid-template-columns:62px 1fr auto;gap:2px 10px;padding:8px 14px;border-bottom:1px solid var(--line);font-size:12.5px;align-items:baseline}
.li:last-child{border-bottom:0}
.li .w{font:11px var(--mono);color:var(--mute)}
.li .src2{font-size:10.5px;color:var(--mute);border:1px solid var(--line2);border-radius:4px;padding:0 5px;white-space:nowrap}
/* plate page */
.crumb{display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--mute)}
.crumb .bk{border:1px solid var(--line2);border-radius:7px;padding:3px 10px;color:var(--text);background:var(--panel2);font-weight:550}
.crumb b{color:var(--text);font-weight:600}
.phero{display:grid;grid-template-columns:1fr 400px;gap:16px}
.phero .t{font-size:22px;font-weight:650;letter-spacing:-.015em;margin:4px 0 4px}
.nextbox{border:1px solid rgba(242,181,68,.35);background:var(--youbg);border-radius:10px;padding:13px 15px}
.nextbox .k{font-size:10.5px;font-weight:650;letter-spacing:.08em;text-transform:uppercase;color:var(--you)}
.nextbox .w{font-size:15px;font-weight:600;margin:4px 0 10px}
.pcols{display:grid;grid-template-columns:1fr 340px;gap:16px}
.ladder{padding:6px 16px 14px}
.rung{display:grid;grid-template-columns:22px 1fr;gap:0 12px;position:relative;padding:10px 0}
.rung .o{width:16px;height:16px;border-radius:50%;border:2px solid var(--ok);background:var(--ok);margin-top:2px;position:relative;z-index:1}
.rung.cur .o{background:var(--bg);border-color:var(--you);box-shadow:0 0 0 4px rgba(242,181,68,.15)}
.rung.fut .o{background:var(--bg);border-color:var(--line2)}
.rung:not(:last-child)::after{content:"";position:absolute;left:9px;top:24px;bottom:-12px;border-left:2px solid var(--line2)}
.rung.dn:not(:last-child)::after{border-left-color:rgba(76,195,138,.5)}
.rung .hd{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.rung .hd .ti{font-weight:600;font-size:13px}
.rung.fut .hd .ti{color:var(--dim);font-weight:550}
.rung .sub{font-size:11.5px;color:var(--mute);margin-top:2px}
.pipe{display:grid;grid-template-columns:112px repeat(var(--steps,7),minmax(0,1fr));gap:3px;align-items:center;margin-top:8px;max-width:760px}
.pipe .lbl{font:11px var(--mono);color:var(--text);padding-right:8px;white-space:nowrap}
.pipe .s{overflow:hidden;text-overflow:ellipsis;height:22px;border-radius:5px;background:#24262b;color:var(--mute);font-size:10.5px;display:flex;align-items:center;justify-content:center;gap:4px;white-space:nowrap;padding:0 4px}
.pipe .s.d{background:rgba(76,195,138,.14);color:var(--ok)}
.pipe .s.c{background:var(--youbg);color:var(--you);border:1px solid rgba(242,181,68,.5);font-weight:650}
.pipe .s.na{background:none;border:1px dashed #2a2c31;color:#4a4d55}
.pipe .s.w{background:rgba(138,164,255,.12);color:var(--team)}
.ev{grid-template-columns:52px 18px 1fr auto}
`
