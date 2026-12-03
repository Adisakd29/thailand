# exec'd at the end of build_region when DEBUG_INT=<interior id>
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.path import Path as MPath
from matplotlib.patches import PathPatch
def drawp(ax, g, **kw):
    for p in getattr(g, 'geoms', [g]):
        if isinstance(p, Polygon) and not p.is_empty:
            verts, codes = [], []
            for r in [p.exterior] + list(p.interiors):
                cs = list(r.coords); verts += cs; codes += [MPath.MOVETO] + [MPath.LINETO] * (len(cs) - 2) + [MPath.CLOSEPOLY]
            ax.add_patch(PathPatch(MPath(verts, codes), **kw))
it = INT_BY_ID[os.environ['DEBUG_INT']]
fig, axs = plt.subplots(1, it.n, figsize=(9 * it.n, 9))
if it.n == 1: axs = [axs]
for f in range(it.n):
    ax = axs[f]
    drawp(ax, it.fp, fc='#eee', ec='k')
    drawp(ax, it.floor_walk(f), fc='#8d8', ec='g', alpha=.6)
    drawp(ax, it.int_wall_poly(f, it.door_gaps(f, False)), fc='#444', ec='none')
    drawp(ax, it.ext_wall_poly(f), fc='#222', ec='none')
    for fu in it.furn:
        if fu['f'] == f: drawp(ax, it.furn_poly(fu), fc='#c96', ec='k', lw=.5)
    for v in it.voids[f]: drawp(ax, v, fc='none', ec='b', hatch='//')
    for o in it.obst[f]: drawp(ax, o, fc='none', ec='r', hatch='\\\\')
    for d in it.doors:
        if d['f'] == f: ax.plot(*d['c'], 'mo')
    for nm, rp in it.rooms[f]:
        q = rp.representative_point(); ok = any(r['ok'] for r in INT_REPORT if r['interior'] == it.id and r['level'] == f and r['room'] == nm)
        ax.text(q.x, q.y, nm, fontsize=7, color='k' if ok else 'r')
    ax.set_aspect('equal'); ax.autoscale(); ax.set_title('floor %d' % f)
plt.savefig('/tmp/int_%s.png' % it.id, dpi=60, bbox_inches='tight')
