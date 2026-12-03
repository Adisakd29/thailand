# exec'd inside build_region namespace: python3 -c "exec(open('tools/build_region.py').read()); exec(open('tools/debug_plot.py').read())"
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon as MP
from matplotlib.path import Path as MPath
from matplotlib.patches import PathPatch
def draw(ax, geom, **kw):
    for g in getattr(geom, 'geoms', [geom]):
        if isinstance(g, Polygon) and not g.is_empty:
            verts, codes = [], []
            for r in [g.exterior] + list(g.interiors):
                cs = list(r.coords); verts += cs; codes += [MPath.MOVETO] + [MPath.LINETO] * (len(cs) - 2) + [MPath.CLOSEPOLY]
            ax.add_patch(PathPatch(MPath(verts, codes), **kw))
VIEW = [float(v) for v in os.environ.get('VIEW', '-120,-200,220,260').split(',')]
fig, ax = plt.subplots(figsize=(14, 18))
draw(ax, water, fc='#9cc9ff', ec='none')
draw(ax, major_carriage, fc='#555', ec='none'); draw(ax, minor_carriage, fc='#999', ec='none')
draw(ax, medians, fc='#c66', ec='none')
draw(ax, walk_free, fc='#7d7', ec='#070', lw=0.3, alpha=.8)
draw(ax, crossing_poly, fc='none', ec='yellow', lw=1.5)
for b in buildings: draw(ax, b['poly'], fc='#d9a' if b['osm'] else '#edb', ec='#844', lw=0.4)
for d in dests: ax.plot(*d['approach'], 'r*', ms=16); ax.text(d['approach'][0]+2, d['approach'][1], d['id'], color='r', fontsize=14)
for x, z in pillars: ax.plot(x, z, 'ks', ms=3)
for r in roads: ax.plot(*r['line'].xy, color='w', lw=0.4)
r_ = astar(dests[0]['_tri'], dests[-1]['_tri'])
if r_:
    ax.plot([tris_g[t]['c'][0] for t in r_[0]], [tris_g[t]['c'][1] for t in r_[0]], 'm-', lw=2)
ax.set_xlim(VIEW[0], VIEW[2]); ax.set_ylim(VIEW[3], VIEW[1]); ax.set_aspect('equal')
plt.savefig(os.environ.get('OUTPNG', '/tmp/debug.png'), dpi=70, bbox_inches='tight')
if os.environ.get('VIEW2'):
    V = [float(v) for v in os.environ['VIEW2'].split(',')]
    fig, ax = plt.subplots(figsize=(12, 14))
    draw(ax, major_carriage, fc='#555', ec='none'); draw(ax, minor_carriage, fc='#999', ec='none')
    draw(ax, major_closed, fc='none', ec='red', lw=1)
    draw(ax, sidewalks, fc='#adf', ec='b', lw=0.5)
    draw(ax, walk_free, fc='#7d7', ec='#070', lw=0.3, alpha=.6)
    draw(ax, crossing_poly, fc='none', ec='orange', lw=1.5)
    for b in buildings: draw(ax, b['poly'], fc='none', ec='#844', lw=1)
    for r in roads:
        ax.plot(*r['line'].xy, color='w', lw=0.6)
        m = r['line'].interpolate(0.5, normalized=True)
        if V[0] < m.x < V[2] and V[1] < m.y < V[3]: ax.text(m.x, m.y, '%s %s w%.1f sw%.1f' % (r['id'], r['hw'], r['hwidth'], r['sidewalk']), fontsize=7)
    for x, z, rr in obst_pts: ax.add_patch(plt.Circle((x, z), rr, color='k'))
    ax.set_xlim(V[0], V[2]); ax.set_ylim(V[3], V[1]); ax.set_aspect('equal')
    plt.savefig('/tmp/debug2.png', dpi=70, bbox_inches='tight')
