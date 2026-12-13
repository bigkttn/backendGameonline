"""
WorkSpace Town — Procedural Stylized Low-Poly PBR 3D Asset Generator
Runs headless inside Blender 5.2.1 LTS:
    "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe" --background --python tools\\blender_generate_assets.py

Generates 15 clean glTF 2.0 binary (.glb) assets (Y-up, meter scale, embedded PBR materials,
identity node transforms, < 120 KB each):
  - 9 Avatar Accessories under frontend/public/models/accessories/
  - 6 Office Decorations under frontend/public/models/props/

Coordinate Convention (Three.js / glTF Y-up):
  +X = Right, +Y = Up, +Z = Forward
  All geometry builders author directly in Three.js Y-up space and convert vertices
  to Blender Z-up via (x, y, z)_gltf -> (x, -z, y)_blender (proper +90 deg X rotation, det=+1),
  which Blender's glTF exporter (export_yup=True) maps directly back to exact (x, y, z)_gltf.
"""

from __future__ import annotations

import json
import math
import os
import struct
import sys
import traceback
from pathlib import Path
from typing import Iterable, List, Optional, Sequence, Tuple

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector


# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent
MODELS_DIR = PROJECT_ROOT / "frontend" / "public" / "models"
ACCESSORIES_DIR = MODELS_DIR / "accessories"
PROPS_DIR = MODELS_DIR / "props"

MAX_FILE_BYTES = 120 * 1024  # 120 KB limit per model


# ---------------------------------------------------------------------------
# Color & Material Helpers (Blender 5.2 Principled BSDF compatible)
# ---------------------------------------------------------------------------
def srgb_to_linear_channel(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(hex_color: str, alpha: float = 1.0) -> Tuple[float, float, float, float]:
    h = hex_color.lstrip("#")
    r = srgb_to_linear_channel(int(h[0:2], 16) / 255.0)
    g = srgb_to_linear_channel(int(h[2:4], 16) / 255.0)
    b = srgb_to_linear_channel(int(h[4:6], 16) / 255.0)
    return (r, g, b, alpha)


def make_material(
    name: str,
    hex_color: str,
    *,
    metallic: float = 0.0,
    roughness: float = 0.55,
    emission_hex: Optional[str] = None,
    emission_strength: float = 0.0,
    coat_weight: float = 0.0,
    coat_roughness: float = 0.12,
    alpha: float = 1.0,
    double_sided: bool = False,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    if mat.node_tree is None:
        mat.use_nodes = True
    mat.use_backface_culling = not double_sided
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nt.nodes.new(type="ShaderNodeBsdfPrincipled")

    bsdf.inputs["Base Color"].default_value = hex_to_linear(hex_color, 1.0)
    bsdf.inputs["Metallic"].default_value = float(metallic)
    bsdf.inputs["Roughness"].default_value = float(roughness)

    if "Alpha" in bsdf.inputs and alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = float(alpha)
        if hasattr(mat, "blend_method"):
            mat.blend_method = "BLEND"

    if coat_weight > 0.0 and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = float(coat_weight)
        if "Coat Roughness" in bsdf.inputs:
            bsdf.inputs["Coat Roughness"].default_value = float(coat_roughness)

    if emission_hex is not None and emission_strength > 0.0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = hex_to_linear(emission_hex, 1.0)
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = float(emission_strength)

    return mat


# ---------------------------------------------------------------------------
# Scene & Export Helpers
# ---------------------------------------------------------------------------
def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def yup_to_bl(v: Vector) -> Vector:
    """Convert Three.js Y-up (x, y, z) to Blender Z-up (x, -z, y)."""
    return Vector((v.x, -v.z, v.y))


def make_transform_yup(
    center: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    rot_euler: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    scale: Tuple[float, float, float] = (1.0, 1.0, 1.0),
) -> Matrix:
    t = Matrix.Translation(Vector(center))
    r = Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    s = Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
    return t @ r @ s


def create_object_from_bmesh_yup(
    name: str,
    bm: bmesh.types.BMesh,
    material: bpy.types.Material,
    *,
    smooth: bool = True,
    recalc_normals: bool = True,
) -> bpy.types.Object:
    """Transform bmesh vertices from Y-up to Blender Z-up, finalize normals & object."""
    assert len(bm.verts) > 0 and len(bm.faces) > 0, f"Empty bmesh for {name}"
    for v in bm.verts:
        v.co = yup_to_bl(v.co)

    if recalc_normals:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    for poly in mesh.polygons:
        poly.use_smooth = smooth

    mesh.materials.append(material)
    mesh.update()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def ground_objects_to_y0(objects: Sequence[bpy.types.Object]) -> None:
    """Shift all Blender Z-up vertices so the combined prop rests exactly on glTF y=0 (Blender z=0)."""
    min_z = min(v.co.z for o in objects for v in o.data.vertices)
    if abs(min_z) > 1e-6:
        for o in objects:
            for v in o.data.vertices:
                v.co.z -= min_z
            o.data.update()


def export_selected_glb(objects: Sequence[bpy.types.Object], filepath: Path, *, ground_y0: bool = False) -> None:
    if ground_y0:
        ground_objects_to_y0(objects)
    filepath.parent.mkdir(parents=True, exist_ok=True)
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in objects:
        o.select_set(True)
    if objects:
        bpy.context.view_layer.objects.active = objects[0]

    bpy.ops.export_scene.gltf(
        filepath=str(filepath),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_normals=True,
        export_texcoords=False,
        export_animations=False,
        export_cameras=False,
        export_lights=False,
        export_draco_mesh_compression_enable=False,
        export_meshopt_compression_enable=False,
    )


# ---------------------------------------------------------------------------
# Y-Up Procedural BMesh Primitives
# ---------------------------------------------------------------------------
def bm_box(
    center: Tuple[float, float, float],
    size: Tuple[float, float, float],
    *,
    rot: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.0,
    bevel_segs: int = 2,
) -> bmesh.types.BMesh:
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel > 0.0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel,
            offset_type="OFFSET",
            segments=bevel_segs,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    xform = make_transform_yup(center, rot)
    bmesh.ops.transform(bm, matrix=xform, verts=bm.verts)
    return bm


def bm_sphere(
    center: Tuple[float, float, float],
    radius: float,
    *,
    u_segs: int = 16,
    v_segs: int = 10,
    scale: Tuple[float, float, float] = (1.0, 1.0, 1.0),
    rot: Tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bmesh.types.BMesh:
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u_segs, v_segments=v_segs, radius=radius)
    # Rotate sphere poles from Blender Z to Y-up
    bmesh.ops.rotate(bm, matrix=Matrix.Rotation(math.pi / 2.0, 3, "X"), verts=bm.verts)
    xform = make_transform_yup(center, rot, scale)
    bmesh.ops.transform(bm, matrix=xform, verts=bm.verts)
    return bm


def bm_cylinder(
    center: Tuple[float, float, float],
    r_bottom: float,
    r_top: float,
    height: float,
    *,
    segs: int = 18,
    rot: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    cap_ends: bool = True,
    bevel_caps: float = 0.0,
) -> bmesh.types.BMesh:
    """Cylinder/frustum aligned along +Y axis by default."""
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=cap_ends,
        cap_tris=False,
        segments=segs,
        radius1=r_bottom,
        radius2=r_top,
        depth=height,
    )
    # create_cone aligns along Z; rotate -90 deg around X so +Z becomes +Y
    bmesh.ops.rotate(bm, matrix=Matrix.Rotation(-math.pi / 2.0, 3, "X"), verts=bm.verts)
    if bevel_caps > 0.0 and cap_ends:
        cap_edges = [
            e for e in bm.edges
            if len(e.link_faces) == 2 and abs(e.verts[0].co.y - e.verts[1].co.y) < 1e-4
        ]
        if cap_edges:
            bmesh.ops.bevel(
                bm,
                geom=cap_edges,
                offset=bevel_caps,
                offset_type="OFFSET",
                segments=2,
                profile=0.5,
                affect="EDGES",
                clamp_overlap=True,
            )
    xform = make_transform_yup(center, rot)
    bmesh.ops.transform(bm, matrix=xform, verts=bm.verts)
    return bm


def bm_lathe(
    profile_ry: Sequence[Tuple[float, float]],
    *,
    segs: int = 20,
    center: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    rot: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    cap_bottom: bool = True,
    cap_top: bool = True,
) -> bmesh.types.BMesh:
    """Revolve a list of (radius, y) points around the Y axis."""
    bm = bmesh.new()
    rings: List[List[bmesh.types.BMVert]] = []
    for r, y in profile_ry:
        ring: List[bmesh.types.BMVert] = []
        for i in range(segs):
            ang = (2.0 * math.pi * i) / segs
            v = bm.verts.new((r * math.cos(ang), y, r * math.sin(ang)))
            ring.append(v)
        rings.append(ring)

    for ri in range(len(rings) - 1):
        r0 = rings[ri]
        r1 = rings[ri + 1]
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))

    if cap_bottom and profile_ry[0][0] > 1e-5:
        bm.faces.new(list(reversed(rings[0])))
    if cap_top and profile_ry[-1][0] > 1e-5:
        bm.faces.new(rings[-1])

    xform = make_transform_yup(center, rot)
    bmesh.ops.transform(bm, matrix=xform, verts=bm.verts)
    return bm


def bm_torus(
    center: Tuple[float, float, float],
    major_r: float,
    minor_r: float,
    *,
    major_segs: int = 28,
    minor_segs: int = 12,
    arc_start: float = 0.0,
    arc_end: float = 2.0 * math.pi,
    plane: str = "XZ",
    rot: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    minor_scale: Tuple[float, float] = (1.0, 1.0),
    cap_arc: bool = True,
) -> bmesh.types.BMesh:
    """Torus or open torus arc lying in XZ (horizontal) or XY (vertical) plane."""
    bm = bmesh.new()
    is_closed = abs((arc_end - arc_start) - 2.0 * math.pi) < 1e-4
    ring_count = major_segs if is_closed else major_segs + 1
    rings: List[List[bmesh.types.BMVert]] = []

    for i in range(ring_count):
        t = i / major_segs
        ang = arc_start + t * (arc_end - arc_start)
        ca, sa = math.cos(ang), math.sin(ang)
        if plane == "XZ":
            c = Vector((major_r * ca, 0.0, major_r * sa))
            radial = Vector((ca, 0.0, sa))
            normal = Vector((0.0, 1.0, 0.0))
        elif plane == "XY":
            c = Vector((major_r * ca, major_r * sa, 0.0))
            radial = Vector((ca, sa, 0.0))
            normal = Vector((0.0, 0.0, 1.0))
        else:  # YZ
            c = Vector((0.0, major_r * ca, major_r * sa))
            radial = Vector((0.0, ca, sa))
            normal = Vector((1.0, 0.0, 0.0))

        ring: List[bmesh.types.BMVert] = []
        for j in range(minor_segs):
            phi = (2.0 * math.pi * j) / minor_segs
            off = radial * (minor_r * minor_scale[0] * math.cos(phi)) + normal * (
                minor_r * minor_scale[1] * math.sin(phi)
            )
            ring.append(bm.verts.new(c + off))
        rings.append(ring)

    num_links = major_segs if is_closed else major_segs
    for i in range(num_links):
        r0 = rings[i]
        r1 = rings[(i + 1) % ring_count]
        for j in range(minor_segs):
            nj = (j + 1) % minor_segs
            bm.faces.new((r0[j], r1[j], r1[nj], r0[nj]))

    if not is_closed and cap_arc:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])

    xform = make_transform_yup(center, rot)
    bmesh.ops.transform(bm, matrix=xform, verts=bm.verts)
    return bm


def bm_tube_curve(
    points: Sequence[Tuple[float, float, float]],
    radii: Sequence[float] | float,
    *,
    ring_segs: int = 12,
    cap_start: bool = True,
    cap_end: bool = True,
    aspect: Tuple[float, float] = (1.0, 1.0),
) -> bmesh.types.BMesh:
    """Sweep a circular/elliptical tube along a 3D polyline using parallel transport frames."""
    pts = [Vector(p) for p in points]
    if isinstance(radii, (int, float)):
        rad_list = [float(radii)] * len(pts)
    else:
        rad_list = [float(r) for r in radii]

    bm = bmesh.new()
    n_pts = len(pts)
    assert n_pts >= 2

    # Compute tangents
    tangents: List[Vector] = []
    for i in range(n_pts):
        if i == 0:
            t = (pts[1] - pts[0]).normalized()
        elif i == n_pts - 1:
            t = (pts[-1] - pts[-2]).normalized()
        else:
            t = (pts[i + 1] - pts[i - 1]).normalized()
        tangents.append(t)

    # Parallel transport frame to avoid twisting
    up_ref = Vector((0.0, 1.0, 0.0))
    if abs(tangents[0].dot(up_ref)) > 0.92:
        up_ref = Vector((0.0, 0.0, 1.0))
    n_vec = tangents[0].cross(up_ref).normalized()
    b_vec = tangents[0].cross(n_vec).normalized()

    rings: List[List[bmesh.types.BMVert]] = []
    for i in range(n_pts):
        if i > 0:
            t_prev, t_cur = tangents[i - 1], tangents[i]
            axis = t_prev.cross(t_cur)
            if axis.length > 1e-6:
                ang = t_prev.angle(t_cur)
                rot_m = Matrix.Rotation(ang, 3, axis.normalized())
                n_vec = (rot_m @ n_vec).normalized()
                b_vec = t_cur.cross(n_vec).normalized()

        r = rad_list[i]
        ring: List[bmesh.types.BMVert] = []
        for j in range(ring_segs):
            phi = (2.0 * math.pi * j) / ring_segs
            off = n_vec * (r * aspect[0] * math.cos(phi)) + b_vec * (r * aspect[1] * math.sin(phi))
            ring.append(bm.verts.new(pts[i] + off))
        rings.append(ring)

    for i in range(n_pts - 1):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(ring_segs):
            nj = (j + 1) % ring_segs
            bm.faces.new((r0[j], r1[j], r1[nj], r0[nj]))

    if cap_start:
        bm.faces.new(list(reversed(rings[0])))
    if cap_end:
        bm.faces.new(rings[-1])

    return bm


def bm_octahedron(
    center: Tuple[float, float, float],
    radius: float,
    *,
    scale: Tuple[float, float, float] = (1.0, 1.0, 1.0),
    rot: Tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bmesh.types.BMesh:
    """Faceted gem diamond/octahedron."""
    bm = bmesh.new()
    top = bm.verts.new((0.0, radius, 0.0))
    bot = bm.verts.new((0.0, -radius, 0.0))
    ring = [
        bm.verts.new((radius * math.cos(a), 0.0, radius * math.sin(a)))
        for a in [i * math.pi / 3.0 for i in range(6)]
    ]
    for i in range(6):
        ni = (i + 1) % 6
        bm.faces.new((ring[i], ring[ni], top))
        bm.faces.new((ring[ni], ring[i], bot))
    xform = make_transform_yup(center, rot, scale)
    bmesh.ops.transform(bm, matrix=xform, verts=bm.verts)
    return bm


def bm_prism_2d(
    pts_2d: Sequence[Tuple[float, float]],
    thickness: float,
    *,
    plane: str = "XY",
    center: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    rot: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.0,
) -> bmesh.types.BMesh:
    """Extrude a 2D polygon symmetrically by `thickness` along the plane normal."""
    bm = bmesh.new()
    half = thickness * 0.5
    front: List[bmesh.types.BMVert] = []
    back: List[bmesh.types.BMVert] = []
    for u, v in pts_2d:
        if plane == "XY":
            front.append(bm.verts.new((u, v, half)))
            back.append(bm.verts.new((u, v, -half)))
        elif plane == "XZ":
            front.append(bm.verts.new((u, half, v)))
            back.append(bm.verts.new((u, -half, v)))
        else:  # YZ
            front.append(bm.verts.new((half, u, v)))
            back.append(bm.verts.new((-half, u, v)))

    bm.faces.new(front)
    bm.faces.new(list(reversed(back)))
    n = len(pts_2d)
    for i in range(n):
        ni = (i + 1) % n
        bm.faces.new((front[i], back[i], back[ni], front[ni]))

    if bevel > 0.0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel,
            offset_type="OFFSET",
            segments=2,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )

    xform = make_transform_yup(center, rot)
    bmesh.ops.transform(bm, matrix=xform, verts=bm.verts)
    return bm


def bm_merge(bmeshes: Sequence[bmesh.types.BMesh]) -> bmesh.types.BMesh:
    """Merge multiple Y-up bmeshes into one bmesh and free the inputs."""
    out = bmesh.new()
    for src in bmeshes:
        vmap = {v: out.verts.new(v.co) for v in src.verts}
        for f in src.faces:
            out.faces.new([vmap[v] for v in f.verts])
        src.free()
    return out


# ===========================================================================
# 1. AVATAR ACCESSORIES (Origin = Avatar Head Center (0,0,0), Facing +Z)
#    Avatar3D reference: head r=0.28, hairCap r=0.295 @ y=+0.02 (top y=+0.315),
#    eyes @ (±0.10, +0.02, +0.255..+0.291), torso capsule r=0.29 @ y=-0.56.
# ===========================================================================

def build_crown() -> Path:
    reset_scene()
    objs: List[bpy.types.Object] = []

    mat_gold = make_material("Crown_Gold", "#F5C542", metallic=0.88, roughness=0.22, coat_weight=0.25)
    mat_gold_dark = make_material("Crown_GoldTrim", "#D97706", metallic=0.85, roughness=0.28)
    mat_velvet = make_material("Crown_Velvet", "#881337", metallic=0.0, roughness=0.86)
    mat_ruby = make_material(
        "Crown_Ruby", "#E11D48", metallic=0.15, roughness=0.10,
        emission_hex="#E11D48", emission_strength=0.45, coat_weight=0.9
    )
    mat_sapphire = make_material(
        "Crown_Sapphire", "#2563EB", metallic=0.15, roughness=0.10,
        emission_hex="#3B82F6", emission_strength=0.40, coat_weight=0.9
    )

    # Crown sculpted ring with 6 royal points (sits snugly atop hairCap around y=0.24..0.40)
    n_points = 6
    segs_per_point = 6
    total_segs = n_points * segs_per_point
    r_base_out = 0.205
    r_base_in = 0.175
    r_top_out = 0.232
    r_top_in = 0.204
    y_bot = 0.240

    bm = bmesh.new()
    bot_out, bot_in, top_out, top_in = [], [], [], []
    for i in range(total_segs):
        ang = (2.0 * math.pi * i) / total_segs + math.pi / 2.0  # put point 0 squarely at +Z
        # Wave height creating 6 regal pointed peaks
        phase = (i % segs_per_point) / segs_per_point
        tri = 1.0 - abs(phase * 2.0 - 1.0)  # 0 at valley, 1 at peak (phase=0.5)
        # Shift so i=0 is a peak
        phase0 = ((i + segs_per_point // 2) % segs_per_point) / segs_per_point
        peak_shape = (1.0 - abs(phase0 * 2.0 - 1.0)) ** 1.35
        y_top = 0.305 + 0.088 * peak_shape
        r_flare = 0.012 * peak_shape

        ca, sa = math.cos(ang), math.sin(ang)
        bot_out.append(bm.verts.new((r_base_out * ca, y_bot, r_base_out * sa)))
        bot_in.append(bm.verts.new((r_base_in * ca, y_bot, r_base_in * sa)))
        top_out.append(bm.verts.new(((r_top_out + r_flare) * ca, y_top, (r_top_out + r_flare) * sa)))
        top_in.append(bm.verts.new(((r_top_in + r_flare) * ca, y_top, (r_top_in + r_flare) * sa)))

    for i in range(total_segs):
        ni = (i + 1) % total_segs
        bm.faces.new((bot_out[i], bot_out[ni], top_out[ni], top_out[i]))
        bm.faces.new((top_in[i], top_in[ni], bot_in[ni], bot_in[i]))
        bm.faces.new((top_out[i], top_out[ni], top_in[ni], top_in[i]))
        bm.faces.new((bot_in[i], bot_in[ni], bot_out[ni], bot_out[i]))

    objs.append(create_object_from_bmesh_yup("Crown_Body", bm, mat_gold, smooth=False))

    # Rolled gold lower and upper trim moldings + pearl finials atop the 6 peaks
    trim_bms = [
        bm_torus((0.0, y_bot + 0.008, 0.0), r_base_out + 0.003, 0.011, major_segs=28, minor_segs=8),
        bm_torus((0.0, y_bot + 0.056, 0.0), r_base_out + 0.010, 0.008, major_segs=28, minor_segs=8),
    ]
    for p in range(n_points):
        ang = (2.0 * math.pi * p) / n_points + math.pi / 2.0
        ca, sa = math.cos(ang), math.sin(ang)
        r_tip = r_top_out + 0.004
        trim_bms.append(bm_sphere((r_tip * ca, 0.402, r_tip * sa), 0.016, u_segs=10, v_segs=8))
    objs.append(create_object_from_bmesh_yup("Crown_TrimAndOrbs", bm_merge(trim_bms), mat_gold_dark, smooth=True))

    # Velvet inner dome cap (sits cleanly over hairCap top y=0.315)
    velvet_bm = bm_sphere((0.0, 0.285, 0.0), 0.175, u_segs=16, v_segs=10, scale=(1.0, 0.38, 1.0))
    objs.append(create_object_from_bmesh_yup("Crown_VelvetCap", velvet_bm, mat_velvet, smooth=True))

    # 6 alternating Ruby & Sapphire gems mounted around the crown band (front +Z is a big Ruby!)
    ruby_bms: List[bmesh.types.BMesh] = []
    sapphire_bms: List[bmesh.types.BMesh] = []
    bezel_bms: List[bmesh.types.BMesh] = []
    for p in range(n_points):
        ang = (2.0 * math.pi * p) / n_points + math.pi / 2.0
        ca, sa = math.cos(ang), math.sin(ang)
        r_gem = r_base_out + 0.012
        gx, gy, gz = r_gem * ca, y_bot + 0.034, r_gem * sa
        gem_r = 0.022 if p == 0 else 0.018
        gem = bm_octahedron(
            (gx, gy, gz),
            gem_r,
            scale=(0.85, 1.15, 0.55),
            rot=(0.0, -(ang - math.pi / 2.0), 0.0),
        )
        if p % 2 == 0:
            ruby_bms.append(gem)
        else:
            sapphire_bms.append(gem)
        bezel_bms.append(
            bm_cylinder(
                ((r_gem - 0.005) * ca, gy, (r_gem - 0.005) * sa),
                gem_r * 1.15,
                gem_r * 1.05,
                0.012,
                segs=8,
                rot=(math.pi / 2.0, -(ang - math.pi / 2.0), 0.0),
            )
        )

    objs.append(create_object_from_bmesh_yup("Crown_Bezels", bm_merge(bezel_bms), mat_gold_dark, smooth=False))
    objs.append(create_object_from_bmesh_yup("Crown_Rubies", bm_merge(ruby_bms), mat_ruby, smooth=False))
    objs.append(create_object_from_bmesh_yup("Crown_Sapphires", bm_merge(sapphire_bms), mat_sapphire, smooth=False))

    out = ACCESSORIES_DIR / "crown.glb"
    export_selected_glb(objs, out)
    return out


def build_cat_ears() -> Path:
    reset_scene()
    objs: List[bpy.types.Object] = []

    mat_band = make_material("CatEars_Band", "#1E1B2E", metallic=0.18, roughness=0.38, coat_weight=0.25)
    mat_fur = make_material("CatEars_Outer", "#1E293B", metallic=0.04, roughness=0.68)
    mat_pink = make_material("CatEars_InnerPink", "#F472B6", metallic=0.0, roughness=0.58)
    mat_gold = make_material("CatEars_Accent", "#FBBF24", metallic=0.88, roughness=0.22)

    # Sleek curved headband hugging hairCap (radius 0.306m centered at y=+0.02)
    band_pts = []
    band_rads = []
    n_arc = 22
    for i in range(n_arc + 1):
        t = i / n_arc
        # Angle from 15 deg (right temple) over 90 deg (top) to 165 deg (left temple)
        ang = math.radians(14.0 + t * 152.0)
        r = 0.306
        x = r * math.cos(ang)
        y = 0.02 + r * math.sin(ang)
        z = 0.01 * math.sin(ang)
        band_pts.append((x, y, z))
        # Slightly wider at top, tapered cleanly at tips
        taper = 0.65 + 0.35 * math.sin(t * math.pi)
        band_rads.append(0.015 * taper)

    band_bm = bm_tube_curve(band_pts, band_rads, ring_segs=10, aspect=(0.7, 1.45))
    objs.append(create_object_from_bmesh_yup("CatEars_Headband", band_bm, mat_band, smooth=True))

    # Sculpted twin cat ears (rounded back, cute recessed pink inner triangle facing +Z)
    outer_bms: List[bmesh.types.BMesh] = []
    inner_bms: List[bmesh.types.BMesh] = []

    def make_cat_ear(side: int) -> Tuple[bmesh.types.BMesh, bmesh.types.BMesh]:
        # Build sculpted multi-ring cat ear locally then place on headband
        ear_bm = bmesh.new()
        # Rings from base (y=0) to pointed soft tip (y=0.175)
        levels = [
            # (y, width_x, back_z, front_z, x_shift)
            (0.000, 0.068, -0.028, 0.020, 0.000),
            (0.045, 0.060, -0.032, 0.016, 0.004 * side),
            (0.095, 0.044, -0.026, 0.010, 0.008 * side),
            (0.140, 0.022, -0.016, 0.006, 0.010 * side),
            (0.172, 0.007, -0.006, 0.004, 0.011 * side),
        ]
        n_ring = 12
        rings: List[List[bmesh.types.BMVert]] = []
        for y, wx, bz, fz, xs in levels:
            ring = []
            for j in range(n_ring):
                phi = (2.0 * math.pi * j) / n_ring
                vx = xs + wx * math.cos(phi)
                sp = math.sin(phi)
                vz = fz * sp if sp >= 0 else -bz * sp  # note bz is negative
                # Slight inward scoop on front face
                if sp > 0.3:
                    vz -= 0.007 * (sp - 0.3)
                ring.append(ear_bm.verts.new((vx, y, vz)))
            rings.append(ring)

        for li in range(len(rings) - 1):
            r0, r1 = rings[li], rings[li + 1]
            for j in range(n_ring):
                nj = (j + 1) % n_ring
                ear_bm.faces.new((r0[j], r1[j], r1[nj], r0[nj]))
        ear_bm.faces.new(list(reversed(rings[0])))
        ear_bm.faces.new(rings[-1])

        # Cute pink inner triangle pad nested right in front of the ear
        pink_pts = [
            (-0.040, 0.018),
            (0.040, 0.018),
            (0.024, 0.088),
            (0.008 * side, 0.132),
            (-0.024, 0.088),
        ]
        pink_bm = bm_prism_2d(pink_pts, 0.014, plane="XY", center=(0.0, 0.0, 0.012), bevel=0.003)

        # Position ear along headband at +-36 deg from vertical
        ang = math.radians(90.0 - 36.0 * side)
        ex = 0.295 * math.cos(ang)
        ey = 0.02 + 0.295 * math.sin(ang)
        ez = 0.012
        # Tilt outward (-30 deg * side around Z) and slightly angled forward toward +Z
        xform = make_transform_yup(
            (ex, ey, ez),
            (math.radians(8.0), math.radians(-14.0 * side), math.radians(-30.0 * side)),
        )
        bmesh.ops.transform(ear_bm, matrix=xform, verts=ear_bm.verts)
        bmesh.ops.transform(pink_bm, matrix=xform, verts=pink_bm.verts)
        return ear_bm, pink_bm

    for s in (-1, 1):
        eo, ei = make_cat_ear(s)
        outer_bms.append(eo)
        inner_bms.append(ei)

    objs.append(create_object_from_bmesh_yup("CatEars_OuterShell", bm_merge(outer_bms), mat_fur, smooth=True))
    objs.append(create_object_from_bmesh_yup("CatEars_InnerPink", bm_merge(inner_bms), mat_pink, smooth=True))

    # Tiny cute golden piercing ring on left ear outer edge for stylized polish
    ring_bm = bm_torus((-0.232, 0.345, 0.016), 0.018, 0.0045, major_segs=14, minor_segs=8, plane="YZ")
    objs.append(create_object_from_bmesh_yup("CatEars_GoldRing", ring_bm, mat_gold, smooth=True))

    out = ACCESSORIES_DIR / "cat_ears.glb"
    export_selected_glb(objs, out)
    return out


def build_vr_headset() -> Path:
    reset_scene()
    objs: List[bpy.types.Object] = []

    mat_white = make_material("VR_WhiteShell", "#F1F5F9", metallic=0.12, roughness=0.22, coat_weight=0.45)
    mat_indigo = make_material("VR_IndigoPlate", "#1E1B4B", metallic=0.42, roughness=0.16, coat_weight=0.6)
    mat_foam = make_material("VR_FoamGasket", "#0F172A", metallic=0.0, roughness=0.88)
    mat_strap = make_material("VR_Strap", "#312E81", metallic=0.08, roughness=0.65)
    mat_cyan = make_material(
        "VR_CyanLED", "#22D3EE", metallic=0.1, roughness=0.15,
        emission_hex="#06B6D4", emission_strength=3.0
    )

    def curved_visor_block(
        width: float,
        height: float,
        z_back: float,
        z_front: float,
        y_center: float,
        curve_depth: float,
        x_segs: int = 12,
    ) -> bmesh.types.BMesh:
        bm = bmesh.new()
        rings = []
        hw, hh = width * 0.5, height * 0.5
        for ix in range(x_segs + 1):
            u = (ix / x_segs) * 2.0 - 1.0  # -1..1
            x = u * hw
            # Smooth wrap curve pulling outer edges back toward temples
            dz = -curve_depth * (u * u)
            # Soft vertical taper at extreme edges
            hy = hh * (1.0 - 0.12 * (u * u))
            # 4 corners of cross section (beveled octagon-like)
            b_edge = 0.014
            pts = [
                (x, y_center - hy + b_edge, z_front + dz),
                (x, y_center + hy - b_edge, z_front + dz),
                (x, y_center + hy, z_front + dz - b_edge),
                (x, y_center + hy, z_back + dz + b_edge),
                (x, y_center + hy - b_edge, z_back + dz),
                (x, y_center - hy + b_edge, z_back + dz),
                (x, y_center - hy, z_back + dz + b_edge),
                (x, y_center - hy, z_front + dz - b_edge),
            ]
            rings.append([bm.verts.new(p) for p in pts])

        n_c = len(rings[0])
        for ix in range(x_segs):
            r0, r1 = rings[ix], rings[ix + 1]
            for j in range(n_c):
                nj = (j + 1) % n_c
                bm.faces.new((r0[j], r1[j], r1[nj], r0[nj]))
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
        return bm

    # Main white curved VR shell sitting cleanly in front of eyes (y=+0.02, z=+0.26..+0.38)
    visor_bm = curved_visor_block(0.45, 0.18, 0.255, 0.375, 0.025, curve_depth=0.075, x_segs=14)
    objs.append(create_object_from_bmesh_yup("VR_MainShell", visor_bm, mat_white, smooth=True))

    # Glossy indigo front faceplate inset
    plate_bm = curved_visor_block(0.40, 0.135, 0.355, 0.388, 0.025, curve_depth=0.072, x_segs=14)
    objs.append(create_object_from_bmesh_yup("VR_FrontPlate", plate_bm, mat_indigo, smooth=True))

    # Soft dark foam cushion sealing cleanly against the face
    foam_bm = curved_visor_block(0.41, 0.155, 0.215, 0.265, 0.025, curve_depth=0.078, x_segs=12)
    objs.append(create_object_from_bmesh_yup("VR_FaceFoam", foam_bm, mat_foam, smooth=True))

    # Glowing cyan LED visor bar sweeping across the curved front
    led_pts = []
    for ix in range(15):
        u = (ix / 14.0) * 2.0 - 1.0
        x = u * 0.175
        z = 0.391 - 0.070 * (u * u)
        led_pts.append((x, 0.025, z))
    led_bm = bm_tube_curve(led_pts, 0.009, ring_segs=8, aspect=(1.0, 0.65))
    objs.append(create_object_from_bmesh_yup("VR_CyanStrip", led_bm, mat_cyan, smooth=True))

    # Side pivot pods + horizontal halo head strap wrapping hairCap (r=0.308) + top strap
    strap_bms: List[bmesh.types.BMesh] = []
    # Horizontal wrap-around strap tucking cleanly into the side hinges (x=±0.265, z=+0.19)
    h_pts = []
    for i in range(25):
        theta = math.radians(60.0 + (i / 24.0) * (360.0 - 120.0))
        # Smoothly taper radius from 0.285 at side hinges to 0.306 around back of head
        t_back = max(0.0, -math.cos(theta))
        r = 0.288 + 0.018 * t_back
        x = r * math.sin(theta)
        z = r * math.cos(theta)
        y = 0.028 + 0.018 * t_back
        h_pts.append((x, y, z))
    # For horizontal XZ curve: n_vec is vertical/radial; use slender symmetric oval ribbon so zero wings poke out
    strap_bms.append(bm_tube_curve(h_pts, 0.016, ring_segs=8, aspect=(0.55, 1.25)))

    # Top stabilizing strap from front visor top over hairCap to rear strap
    t_pts = []
    for i in range(17):
        ang = math.radians(28.0 + (i / 16.0) * 145.0)
        r = 0.308
        y = 0.02 + r * math.sin(ang)
        z = r * math.cos(ang)
        t_pts.append((0.0, y, z))
    strap_bms.append(bm_tube_curve(t_pts, 0.015, ring_segs=8, aspect=(1.35, 0.45)))

    # Rear ergonomic battery/counterweight pad at z=-0.315
    strap_bms.append(bm_box((0.0, 0.045, -0.318), (0.14, 0.075, 0.045), bevel=0.014))

    objs.append(create_object_from_bmesh_yup("VR_HeadStrap", bm_merge(strap_bms), mat_strap, smooth=True))

    # Side metallic/white connector hinges
    hinge_bms = [
        bm_cylinder((-0.265, 0.025, 0.19), 0.032, 0.032, 0.045, segs=12, rot=(0.0, 0.0, math.pi / 2.0)),
        bm_cylinder((0.265, 0.025, 0.19), 0.032, 0.032, 0.045, segs=12, rot=(0.0, 0.0, math.pi / 2.0)),
    ]
    objs.append(create_object_from_bmesh_yup("VR_SideHinges", bm_merge(hinge_bms), mat_white, smooth=True))

    out = ACCESSORIES_DIR / "vr_headset.glb"
    export_selected_glb(objs, out)
    return out


def build_wizard_hat() -> Path:
    reset_scene()
    objs: List[bpy.types.Object] = []

    mat_hat = make_material("Wizard_IndigoCloth", "#312E81", metallic=0.05, roughness=0.78)
    mat_band = make_material("Wizard_GoldBand", "#F59E0B", metallic=0.82, roughness=0.26)
    mat_star = make_material(
        "Wizard_GoldStar", "#FDE047", metallic=0.75, roughness=0.22,
        emission_hex="#FACC15", emission_strength=1.5
    )

    # Organic wavy wide wizard brim sitting cleanly around y=0.245 (hairCap r=0.195 at y=0.245)
    bm_brim = bmesh.new()
    segs = 28
    r_inner = 0.210
    r_mid = 0.325
    r_outer = 0.425
    rings_top, rings_bot = [], []
    for rad, h_off, wave_amp in [(r_inner, 0.012, 0.002), (r_mid, 0.004, 0.012), (r_outer, -0.012, 0.024)]:
        rt, rb = [], []
        for i in range(segs):
            ang = (2.0 * math.pi * i) / segs
            wave = math.sin(ang * 3.0 + 0.5) * wave_amp + math.cos(ang * 2.0) * (wave_amp * 0.4)
            y_base = 0.248 + h_off + wave
            ca, sa = math.cos(ang), math.sin(ang)
            rt.append(bm_brim.verts.new((rad * ca, y_base + 0.010, rad * sa)))
            rb.append(bm_brim.verts.new((rad * ca, y_base - 0.008, rad * sa)))
        rings_top.append(rt)
        rings_bot.append(rb)

    for k in range(2):
        for i in range(segs):
            ni = (i + 1) % segs
            bm_brim.faces.new((rings_top[k][i], rings_top[k + 1][i], rings_top[k + 1][ni], rings_top[k][ni]))
            bm_brim.faces.new((rings_bot[k + 1][i], rings_bot[k][i], rings_bot[k][ni], rings_bot[k + 1][ni]))
    # Stitch outer rim and inner rim
    for i in range(segs):
        ni = (i + 1) % segs
        bm_brim.faces.new((rings_top[2][i], rings_bot[2][i], rings_bot[2][ni], rings_top[2][ni]))
        bm_brim.faces.new((rings_bot[0][i], rings_top[0][i], rings_top[0][ni], rings_bot[0][ni]))

    # Curved tilted wizard cone rising from y=0.245 up to charming bent tip at y=0.61
    cone_pts = [
        (0.000, 0.245, 0.000),
        (0.004, 0.325, -0.006),
        (0.018, 0.415, -0.018),
        (0.048, 0.495, -0.042),
        (0.092, 0.558, -0.072),
        (0.145, 0.585, -0.105),
        (0.185, 0.565, -0.130),  # cute slight droop at the very tip!
    ]
    cone_rads = [0.222, 0.175, 0.125, 0.082, 0.046, 0.019, 0.005]
    bm_cone = bm_tube_curve(cone_pts, cone_rads, ring_segs=20, cap_start=True, cap_end=True)

    objs.append(create_object_from_bmesh_yup("Wizard_HatBody", bm_merge([bm_brim, bm_cone]), mat_hat, smooth=True))

    # Golden hatband + front buckle
    band_bm = bm_cylinder((0.001, 0.285, -0.002), 0.214, 0.195, 0.048, segs=24, cap_ends=True)
    buckle_bms = [
        bm_box((0.0, 0.286, 0.208), (0.074, 0.056, 0.016), bevel=0.004),
    ]
    objs.append(create_object_from_bmesh_yup("Wizard_GoldBand", bm_merge([band_bm] + buckle_bms), mat_band, smooth=True))

    # 3 tiny glowing golden accent stars on the cone
    star_coords = [
        (0.075, 0.395, 0.115),
        (-0.095, 0.435, 0.065),
        (0.020, 0.485, 0.068),
    ]
    star_bms = [bm_octahedron(p, 0.018, scale=(1.0, 1.0, 0.45)) for p in star_coords]
    objs.append(create_object_from_bmesh_yup("Wizard_Stars", bm_merge(star_bms), mat_star, smooth=False))

    out = ACCESSORIES_DIR / "wizard_hat.glb"
    export_selected_glb(objs, out)
    return out


def build_halo() -> Path:
    reset_scene()
    objs: List[bpy.types.Object] = []

    mat_halo = make_material(
        "Halo_GoldGlow", "#FDE047", metallic=0.65, roughness=0.18,
        emission_hex="#F59E0B", emission_strength=2.6
    )
    mat_inner = make_material(
        "Halo_CoreGlow", "#FEF9C3", metallic=0.2, roughness=0.12,
        emission_hex="#FEF08A", emission_strength=3.4
    )

    # Floats cleanly at y=+0.405 (clear 9cm gap above hairCap top y=+0.315)
    y_halo = 0.405
    tilt = (math.radians(-4.0), 0.0, 0.0)

    ring_bm = bm_torus((0.0, y_halo, 0.0), 0.205, 0.024, major_segs=32, minor_segs=12, rot=tilt)
    objs.append(create_object_from_bmesh_yup("Halo_MainRing", ring_bm, mat_halo, smooth=True))

    # Inner delicate luminous accent ring + 4 floating sparkle diamonds
    inner_bms = [
        bm_torus((0.0, y_halo, 0.0), 0.168, 0.007, major_segs=28, minor_segs=8, rot=tilt),
    ]
    for i in range(4):
        ang = i * (math.pi / 2.0) + math.pi / 4.0
        sx = 0.245 * math.cos(ang)
        sz = 0.245 * math.sin(ang)
        sy = y_halo + (0.015 if i % 2 == 0 else -0.012)
        inner_bms.append(bm_octahedron((sx, sy, sz), 0.014, scale=(0.65, 1.35, 0.65)))

    objs.append(create_object_from_bmesh_yup("Halo_InnerAndSparkles", bm_merge(inner_bms), mat_inner, smooth=True))

    out = ACCESSORIES_DIR / "halo.glb"
    export_selected_glb(objs, out)
    return out


def build_sunglasses() -> Path:
    reset_scene()
    objs: List[bpy.types.Object] = []

    mat_frame = make_material("Shades_Frame", "#0F172A", metallic=0.35, roughness=0.24, coat_weight=0.4)
    mat_lens = make_material("Shades_Lens", "#090D16", metallic=0.82, roughness=0.06, coat_weight=0.95)
    mat_gold = make_material("Shades_GoldBridge", "#EAB308", metallic=0.92, roughness=0.20)

    # Sits right in front of eyes (eyes at ±0.10, +0.02, +0.255..+0.291) -> lens plane at z=+0.308
    y_eye = 0.026
    z_front = 0.308

    # Stylized wayfarer/aviator silhouette polygon (2D in XY)
    lens_outer_2d = [
        (-0.072, 0.044),
        (0.068, 0.046),
        (0.074, 0.026),
        (0.062, -0.036),
        (0.016, -0.052),
        (-0.038, -0.046),
        (-0.068, -0.018),
        (-0.076, 0.022),
    ]
    lens_inner_2d = [(x * 0.84, y * 0.82) for (x, y) in lens_outer_2d]

    frame_bms: List[bmesh.types.BMesh] = []
    lens_bms: List[bmesh.types.BMesh] = []

    for side in (-1, 1):
        # Mirror horizontally for left vs right eye
        f_pts = [(side * x, y) for (x, y) in lens_outer_2d]
        l_pts = [(side * x, y) for (x, y) in lens_inner_2d]
        if side < 0:
            f_pts.reverse()
            l_pts.reverse()

        yaw = math.radians(-10.0 * side)
        cx = 0.108 * side
        frame_bms.append(
            bm_prism_2d(f_pts, 0.018, plane="XY", center=(cx, y_eye, z_front - 0.004), rot=(0.0, yaw, 0.0), bevel=0.003)
        )
        lens_bms.append(
            bm_prism_2d(l_pts, 0.010, plane="XY", center=(cx, y_eye, z_front + 0.003), rot=(0.0, yaw, 0.0), bevel=0.001)
        )

        # Curved temple arm sweeping cleanly around head radius (0.28) -> x=±0.295 back to ear
        arm_pts = [
            (0.180 * side, y_eye + 0.028, z_front - 0.012),
            (0.268 * side, y_eye + 0.028, z_front - 0.032),
            (0.296 * side, y_eye + 0.026, 0.145),
            (0.294 * side, y_eye + 0.022, 0.010),
            (0.285 * side, y_eye - 0.004, -0.058),
            (0.272 * side, y_eye - 0.036, -0.088),
        ]
        frame_bms.append(bm_tube_curve(arm_pts, 0.009, ring_segs=8, aspect=(0.55, 1.35)))

    objs.append(create_object_from_bmesh_yup("Shades_FramesAndArms", bm_merge(frame_bms), mat_frame, smooth=True))
    objs.append(create_object_from_bmesh_yup("Shades_Lenses", bm_merge(lens_bms), mat_lens, smooth=False))

    # Double gold aviator brow bar + nose bridge + gold corner temple rivets
    gold_bms = [
        bm_box((0.0, y_eye + 0.040, z_front + 0.006), (0.115, 0.011, 0.012), bevel=0.002),
        bm_box((0.0, y_eye + 0.018, z_front + 0.008), (0.075, 0.010, 0.012), bevel=0.002),
        bm_box((-0.175, y_eye + 0.030, z_front + 0.003), (0.018, 0.009, 0.008), rot=(0.0, math.radians(10.0), 0.0)),
        bm_box((0.175, y_eye + 0.030, z_front + 0.003), (0.018, 0.009, 0.008), rot=(0.0, math.radians(-10.0), 0.0)),
    ]
    objs.append(create_object_from_bmesh_yup("Shades_GoldHardware", bm_merge(gold_bms), mat_gold, smooth=True))

    out = ACCESSORIES_DIR / "sunglasses.glb"
    export_selected_glb(objs, out)
    return out


def build_backpack() -> Path:
    reset_scene()
    objs: List[bpy.types.Object] = []

    mat_pack = make_material("Backpack_Body", "#1E293B", metallic=0.06, roughness=0.72)
    mat_pocket = make_material("Backpack_IndigoShell", "#312E81", metallic=0.14, roughness=0.45, coat_weight=0.2)
    mat_strap = make_material("Backpack_Straps", "#334155", metallic=0.04, roughness=0.80)
    mat_metal = make_material("Backpack_Metal", "#CBD5E1", metallic=0.88, roughness=0.25)
    mat_led = make_material(
        "Backpack_LED", "#38BDF8", metallic=0.1, roughness=0.2,
        emission_hex="#38BDF8", emission_strength=2.2
    )

    # Origin = avatar head center. Torso capsule (r=0.29) sits at y=-0.56 (back surface z=-0.29).
    # Pack hugs z=-0.285..-0.475 cleanly on back!
    main_bm = bm_box((0.0, -0.50, -0.382), (0.39, 0.45, 0.19), bevel=0.048, bevel_segs=3)
    objs.append(create_object_from_bmesh_yup("Backpack_MainBody", main_bm, mat_pack, smooth=True))

    # Molded rear-facing tech organizer pocket + side bottle sleeve
    pocket_bms = [
        bm_box((0.0, -0.575, -0.495), (0.31, 0.24, 0.078), bevel=0.026, bevel_segs=2),
        bm_box((0.0, -0.355, -0.472), (0.28, 0.085, 0.032), bevel=0.012, bevel_segs=2),
        bm_cylinder((-0.205, -0.60, -0.385), 0.042, 0.046, 0.14, segs=12),
    ]
    objs.append(create_object_from_bmesh_yup("Backpack_FrontPocket", bm_merge(pocket_bms), mat_pocket, smooth=True))

    # Glowing cyan tech accent strip + metallic zippers & water bottle
    led_bm = bm_box((0.0, -0.450, -0.530), (0.16, 0.014, 0.010), bevel=0.003)
    objs.append(create_object_from_bmesh_yup("Backpack_TechLED", led_bm, mat_led, smooth=True))

    metal_bms = [
        # Mini metallic water bottle tucked into left pocket
        bm_cylinder((-0.205, -0.54, -0.385), 0.036, 0.036, 0.20, segs=14, bevel_caps=0.006),
        bm_cylinder((-0.205, -0.43, -0.385), 0.022, 0.022, 0.030, segs=12),
        # Zipper pulls
        bm_box((0.0, -0.445, -0.534), (0.26, 0.008, 0.008)),
        bm_box((-0.02, -0.460, -0.538), (0.016, 0.028, 0.008)),
    ]
    objs.append(create_object_from_bmesh_yup("Backpack_BottleAndZip", bm_merge(metal_bms), mat_metal, smooth=True))

    # Top webbed carry handle + contoured ergonomic shoulder straps hugging torso outside r=0.295
    strap_bms: List[bmesh.types.BMesh] = []
    handle_pts = [
        (-0.075, -0.285, -0.375),
        (-0.055, -0.220, -0.375),
        (0.000, -0.205, -0.375),
        (0.055, -0.220, -0.375),
        (0.075, -0.285, -0.375),
    ]
    strap_bms.append(bm_tube_curve(handle_pts, 0.015, ring_segs=8, aspect=(1.0, 0.65)))

    for side in (-1, 1):
        # Straps arch over upper shoulders and hug outer torso side (clearing torso r=0.29!)
        s_pts = [
            (0.145 * side, -0.315, -0.295),
            (0.215 * side, -0.275, -0.220),
            (0.265 * side, -0.305, -0.105),
            (0.298 * side, -0.425, -0.060),
            (0.298 * side, -0.555, -0.115),
            (0.255 * side, -0.655, -0.235),
            (0.185 * side, -0.675, -0.315),
        ]
        strap_bms.append(bm_tube_curve(s_pts, 0.024, ring_segs=8, aspect=(1.35, 0.42)))

    objs.append(create_object_from_bmesh_yup("Backpack_StrapsAndHandle", bm_merge(strap_bms), mat_strap, smooth=True))

    out = ACCESSORIES_DIR / "backpack.glb"
    export_selected_glb(objs, out)
    return out


def build_headphones_pro() -> Path:
    reset_scene()
    objs: List[bpy.types.Object] = []

    mat_band = make_material("HP_BandSlate", "#334155", metallic=0.45, roughness=0.34, coat_weight=0.2)
    mat_cushion = make_material("HP_MemoryFoam", "#0F172A", metallic=0.0, roughness=0.86)
    mat_metal = make_material("HP_BrushedAlum", "#CBD5E1", metallic=0.90, roughness=0.22)
    mat_cup = make_material("HP_IndigoShell", "#4F46E5", metallic=0.38, roughness=0.26, coat_weight=0.5)
    mat_led = make_material(
        "HP_AccentRing", "#38BDF8", metallic=0.1, roughness=0.18,
        emission_hex="#38BDF8", emission_strength=2.2
    )

    # Outer headband arch (centered at y=+0.03, radius=0.324m -> clears hairCap top y=+0.315!)
    arch_pts = []
    arch_rads = []
    n_arc = 24
    for i in range(n_arc + 1):
        t = i / n_arc
        ang = math.radians(16.0 + t * 148.0)
        r = 0.326
        arch_pts.append((r * math.cos(ang), 0.03 + r * math.sin(ang), 0.0))
        arch_rads.append(0.022 * (0.78 + 0.22 * math.sin(t * math.pi)))
    band_bm = bm_tube_curve(arch_pts, arch_rads, ring_segs=10, aspect=(0.55, 1.65))
    objs.append(create_object_from_bmesh_yup("Headphones_Band", band_bm, mat_band, smooth=True))

    # Inner soft headband cushion + earcup plush donut cushions
    cush_bms: List[bmesh.types.BMesh] = []
    pad_pts = []
    for i in range(15):
        t = i / 14.0
        ang = math.radians(45.0 + t * 90.0)
        r = 0.310
        pad_pts.append((r * math.cos(ang), 0.03 + r * math.sin(ang), 0.0))
    cush_bms.append(bm_tube_curve(pad_pts, 0.017, ring_segs=8, aspect=(0.55, 1.50)))

    metal_bms: List[bmesh.types.BMesh] = []
    cup_bms: List[bmesh.types.BMesh] = []
    led_bms: List[bmesh.types.BMesh] = []

    for side in (-1, 1):
        # Adjustable metal slider stems from band ends down to earcups
        stem_pts = [
            (0.315 * side, 0.118, 0.0),
            (0.332 * side, 0.060, 0.0),
            (0.342 * side, 0.000, 0.0),
        ]
        metal_bms.append(bm_tube_curve(stem_pts, 0.012, ring_segs=8, aspect=(0.75, 1.35)))

        # Plush over-ear donut cushion hugging x=±0.298 (clears head radius 0.28!)
        cush_bms.append(
            bm_torus(
                (0.296 * side, 0.0, 0.0),
                0.088,
                0.028,
                major_segs=20,
                minor_segs=10,
                plane="YZ",
                minor_scale=(0.85, 1.15),
            )
        )
        # Sculpted studio earcup outer housing (oval-styled)
        cup_bm = bm_cylinder(
            (0.342 * side, 0.0, 0.0),
            0.105,
            0.082,
            0.068,
            segs=20,
            rot=(0.0, 0.0, -math.pi / 2.0 * side),
            bevel_caps=0.014,
        )
        bmesh.ops.scale(cup_bm, vec=Vector((1.0, 1.12, 0.96)), verts=cup_bm.verts)
        cup_bms.append(cup_bm)

        # Glowing cyan-indigo studio LED ring on outer cup faceplate
        led_bms.append(
            bm_torus(
                (0.376 * side, 0.0, 0.0),
                0.058,
                0.008,
                major_segs=20,
                minor_segs=8,
                plane="YZ",
            )
        )

    # Sleek studio boom microphone curving from left earcup forward toward chin
    mic_pts = [
        (-0.335, -0.045, 0.035),
        (-0.325, -0.095, 0.125),
        (-0.270, -0.115, 0.215),
        (-0.195, -0.115, 0.265),
    ]
    metal_bms.append(bm_tube_curve(mic_pts, 0.007, ring_segs=8))
    cush_bms.append(bm_sphere((-0.185, -0.115, 0.272), 0.020, u_segs=10, v_segs=8, scale=(1.2, 0.9, 1.3)))

    objs.append(create_object_from_bmesh_yup("Headphones_Cushions", bm_merge(cush_bms), mat_cushion, smooth=True))
    objs.append(create_object_from_bmesh_yup("Headphones_Hardware", bm_merge(metal_bms), mat_metal, smooth=True))
    objs.append(create_object_from_bmesh_yup("Headphones_Cups", bm_merge(cup_bms), mat_cup, smooth=True))
    objs.append(create_object_from_bmesh_yup("Headphones_LEDRings", bm_merge(led_bms), mat_led, smooth=True))

    out = ACCESSORIES_DIR / "headphones_pro.glb"
    export_selected_glb(objs, out)
    return out


def build_cap_pro() -> Path:
    reset_scene()
    objs: List[bpy.types.Object] = []

    mat_cap = make_material("Cap_CobaltCloth", "#0284C7", metallic=0.04, roughness=0.72)
    mat_under = make_material("Cap_SlateTrim", "#1E293B", metallic=0.06, roughness=0.68)
    mat_patch = make_material("Cap_FrontPatch", "#F8FAFC", metallic=0.05, roughness=0.45)

    # Sculpted 6-panel dome hugging hairCap (hairCap r=0.295 @ y=+0.02 -> dome r=0.314 @ y=+0.055)
    # Build dome cleanly with lathe so rim sits neatly at y=+0.135..+0.365
    dome_profile = []
    n_lat = 10
    r_dome = 0.316
    y_center = 0.052
    for i in range(n_lat + 1):
        # Latitude from 15 deg up to 88 deg
        lat = math.radians(15.0 + (i / n_lat) * 73.0)
        r = r_dome * math.cos(lat)
        y = y_center + r_dome * math.sin(lat)
        dome_profile.append((r, y))
    # Return inner wall lip so cap dome is solid & watertight
    dome_profile.insert(0, (r_dome * math.cos(math.radians(15.0)) - 0.014, y_center + r_dome * math.sin(math.radians(15.0))))
    dome_profile.insert(0, (r_dome * math.cos(math.radians(24.0)) - 0.016, y_center + r_dome * math.sin(math.radians(24.0))))

    dome_bm = bm_lathe(dome_profile, segs=24, cap_bottom=True, cap_top=True)
    # Slight front-to-back athletic oval stretch
    bmesh.ops.scale(dome_bm, vec=Vector((0.98, 1.0, 1.03)), verts=dome_bm.verts)

    # Curved sculpted baseball visor sweeping forward along +Z (y ≈ +0.135..+0.165, z = +0.23..+0.47)
    visor_bm = bmesh.new()
    nx, nz = 12, 5
    top_grid: List[List[bmesh.types.BMVert]] = []
    bot_grid: List[List[bmesh.types.BMVert]] = []
    for iz in range(nz + 1):
        tz = iz / nz  # 0 at brow, 1 at visor tip
        row_t, row_b = [], []
        for ix in range(nx + 1):
            u = (ix / nx) * 2.0 - 1.0  # -1..1 across X
            # Width narrows smoothly along a rounded visor curve toward front tip
            half_w = 0.255 * (1.0 - 0.32 * (tz ** 1.6))
            x = u * half_w
            # Front edge curves forward nicely in the middle
            z_base = 0.225 + 0.055 * (1.0 - u * u)
            z_len = 0.215 * (1.0 - 0.38 * (u * u))
            z = z_base + tz * z_len
            # Classic curved baseball cap arch across X and subtle downward pitch along Z
            arch_drop = -0.042 * (u * u) * (0.45 + 0.55 * tz)
            pitch_drop = -0.022 * tz
            y = 0.162 + arch_drop + pitch_drop
            thick = 0.015 * (1.0 - 0.25 * tz)
            row_t.append(visor_bm.verts.new((x, y + thick * 0.5, z)))
            row_b.append(visor_bm.verts.new((x, y - thick * 0.5, z)))
        top_grid.append(row_t)
        bot_grid.append(row_b)

    for iz in range(nz):
        for ix in range(nx):
            visor_bm.faces.new((top_grid[iz][ix], top_grid[iz][ix + 1], top_grid[iz + 1][ix + 1], top_grid[iz + 1][ix]))
            visor_bm.faces.new((bot_grid[iz][ix], bot_grid[iz + 1][ix], bot_grid[iz + 1][ix + 1], bot_grid[iz][ix + 1]))
    # Stitch edges around visor perimeter
    for ix in range(nx):
        visor_bm.faces.new((top_grid[nz][ix], top_grid[nz][ix + 1], bot_grid[nz][ix + 1], bot_grid[nz][ix]))
        visor_bm.faces.new((bot_grid[0][ix], bot_grid[0][ix + 1], top_grid[0][ix + 1], top_grid[0][ix]))
    for iz in range(nz):
        visor_bm.faces.new((bot_grid[iz][0], top_grid[iz][0], top_grid[iz + 1][0], bot_grid[iz + 1][0]))
        visor_bm.faces.new((top_grid[iz][nx], bot_grid[iz][nx], bot_grid[iz + 1][nx], top_grid[iz + 1][nx]))

    objs.append(create_object_from_bmesh_yup("Cap_DomeAndVisor", bm_merge([dome_bm, visor_bm]), mat_cap, smooth=True))

    # Top squatchee button + rear snapback strap + brow band trim
    trim_bms = [
        bm_cylinder((0.0, 0.368, 0.0), 0.024, 0.020, 0.016, segs=12, bevel_caps=0.004),
        bm_torus(
            (0.0, 0.140, 0.0),
            0.308,
            0.011,
            major_segs=18,
            minor_segs=8,
            arc_start=math.radians(220.0),
            arc_end=math.radians(320.0),
            plane="XZ",
        ),
    ]
    objs.append(create_object_from_bmesh_yup("Cap_ButtonAndStrap", bm_merge(trim_bms), mat_under, smooth=True))

    # Crisp stylized white front emblem badge
    patch_bm = bm_box((0.0, 0.235, 0.278), (0.092, 0.054, 0.016), rot=(math.radians(-30.0), 0.0, 0.0), bevel=0.005)
    objs.append(create_object_from_bmesh_yup("Cap_FrontEmblem", patch_bm, mat_patch, smooth=True))

    out = ACCESSORIES_DIR / "cap_pro.glb"
    export_selected_glb(objs, out)
    return out


# ===========================================================================
# 2. OFFICE 3D DECORATIONS (Origin = Bottom Center y=0, Meter Scale, Facing +Z)
# ===========================================================================

def build_potted_monstera() -> Path:
    reset_scene()
    objs: List[bpy.types.Object] = []

    mat_pot = make_material("Monstera_CeramicPot", "#F1F5F9", metallic=0.04, roughness=0.34, coat_weight=0.35)
    mat_wood = make_material("Monstera_OakStand", "#8B5E3C", metallic=0.0, roughness=0.62)
    mat_soil = make_material("Monstera_Soil", "#291D16", metallic=0.0, roughness=0.95)
    mat_stem = make_material("Monstera_Stem", "#15803D", metallic=0.0, roughness=0.58)
    mat_leaf_a = make_material("Monstera_LeafRich", "#16A34A", metallic=0.02, roughness=0.44, coat_weight=0.18)
    mat_leaf_b = make_material("Monstera_LeafDeep", "#15803D", metallic=0.02, roughness=0.48, coat_weight=0.15)

    # Modern Nordic wooden plant stand legs (resting cleanly at y=0.0)
    wood_bms: List[bmesh.types.BMesh] = []
    for i in range(3):
        ang = (2.0 * math.pi * i) / 3.0 + math.pi / 6.0
        ca, sa = math.cos(ang), math.sin(ang)
        leg_pts = [
            (0.155 * ca, 0.000, 0.155 * sa),
            (0.145 * ca, 0.110, 0.145 * sa),
            (0.150 * ca, 0.220, 0.150 * sa),
        ]
        wood_bms.append(bm_tube_curve(leg_pts, 0.018, ring_segs=8))
    # Cross ring brace
    wood_bms.append(bm_torus((0.0, 0.095, 0.0), 0.146, 0.014, major_segs=18, minor_segs=8))
    objs.append(create_object_from_bmesh_yup("Monstera_WoodStand", bm_merge(wood_bms), mat_wood, smooth=True))

    # Tapered sculptural matte-white ceramic planter pot (y=0.06..0.38)
    pot_profile = [
        (0.115, 0.060),
        (0.135, 0.085),
        (0.165, 0.220),
        (0.172, 0.355),
        (0.176, 0.380),
        (0.154, 0.380),
        (0.148, 0.320),
    ]
    pot_bm = bm_lathe(pot_profile, segs=22, cap_bottom=True, cap_top=False)
    objs.append(create_object_from_bmesh_yup("Monstera_CeramicPot", pot_bm, mat_pot, smooth=True))

    # Dark soil mound inside pot
    soil_bm = bm_sphere((0.0, 0.325, 0.0), 0.148, u_segs=14, v_segs=8, scale=(1.0, 0.22, 1.0))
    objs.append(create_object_from_bmesh_yup("Monstera_Soil", soil_bm, mat_soil, smooth=True))

    def make_monstera_leaf(scale_xy: float) -> bmesh.types.BMesh:
        # Stylized heart-shaped Monstera silhouette with characteristic deep side fenestration notches!
        pts = [
            (0.000, 0.000),
            (0.055, -0.020),
            (0.115, 0.015),
            (0.142, 0.068),
            (0.072, 0.084),   # right notch 1
            (0.155, 0.112),
            (0.146, 0.175),
            (0.068, 0.188),   # right notch 2
            (0.125, 0.220),
            (0.080, 0.278),
            (0.000, 0.320),   # pointed tip
            (-0.080, 0.278),
            (-0.125, 0.220),
            (-0.068, 0.188),  # left notch 2
            (-0.146, 0.175),
            (-0.155, 0.112),
            (-0.072, 0.084),  # left notch 1
            (-0.142, 0.068),
            (-0.115, 0.015),
            (-0.055, -0.020),
        ]
        scaled = [(x * scale_xy, z * scale_xy) for (x, z) in pts]
        bm = bm_prism_2d(scaled, 0.011, plane="XZ")
        # Add natural gentle droop curvature along Z (+Z is leaf tip) and slight V-fold across X
        for v in bm.verts:
            z_norm = max(0.0, v.co.z / (0.32 * scale_xy))
            v.co.y += -0.065 * (z_norm ** 1.8) * scale_xy + abs(v.co.x) * 0.14
        return bm

    # 8 lush radiating stems + leaves reaching total height ~1.05m
    stem_bms: List[bmesh.types.BMesh] = []
    leaves_a: List[bmesh.types.BMesh] = []
    leaves_b: List[bmesh.types.BMesh] = []

    leaf_specs = [
        # (azimuth_deg, top_y, radial_reach, leaf_scale, pitch_deg, color_alt)
        (15, 1.01, 0.16, 1.05, 14, 0),
        (135, 0.96, 0.18, 1.00, 18, 1),
        (250, 0.92, 0.19, 0.98, 20, 0),
        (75, 0.80, 0.23, 0.95, 28, 1),
        (195, 0.76, 0.24, 0.92, 30, 0),
        (310, 0.74, 0.23, 0.92, 28, 1),
        (45, 0.58, 0.22, 0.80, 38, 0),
        (225, 0.56, 0.22, 0.78, 40, 1),
    ]

    for az_deg, top_y, reach, l_scale, pitch_deg, alt in leaf_specs:
        az = math.radians(az_deg)
        ca, sa = math.cos(az), math.sin(az)
        p0 = (0.02 * ca, 0.31, 0.02 * sa)
        p1 = (reach * 0.35 * ca, 0.31 + (top_y - 0.31) * 0.48, reach * 0.35 * sa)
        p2 = (reach * 0.78 * ca, 0.31 + (top_y - 0.31) * 0.86, reach * 0.78 * sa)
        p3 = (reach * ca, top_y, reach * sa)
        stem_bms.append(bm_tube_curve([p0, p1, p2, p3], [0.013, 0.011, 0.009, 0.007], ring_segs=7))

        leaf = make_monstera_leaf(l_scale)
        # Rotate leaf to point outward along azimuth (leaf tip is +Z locally -> yaw = atan2(x, z))
        yaw = math.atan2(ca, sa)
        xform = make_transform_yup(p3, (math.radians(pitch_deg), yaw, 0.0))
        bmesh.ops.transform(leaf, matrix=xform, verts=leaf.verts)
        if alt == 0:
            leaves_a.append(leaf)
        else:
            leaves_b.append(leaf)

    objs.append(create_object_from_bmesh_yup("Monstera_Stems", bm_merge(stem_bms), mat_stem, smooth=True))
    objs.append(create_object_from_bmesh_yup("Monstera_LeavesBright", bm_merge(leaves_a), mat_leaf_a, smooth=True))
    objs.append(create_object_from_bmesh_yup("Monstera_LeavesDeep", bm_merge(leaves_b), mat_leaf_b, smooth=True))

    out = PROPS_DIR / "potted_monstera.glb"
    export_selected_glb(objs, out, ground_y0=True)
    return out


def build_desk_lamp() -> Path:
    reset_scene()
    objs: List[bpy.types.Object] = []

    mat_dark = make_material("Lamp_MatteSlate", "#1E293B", metallic=0.35, roughness=0.38, coat_weight=0.2)
    mat_brass = make_material("Lamp_BrushedBrass", "#EAB308", metallic=0.88, roughness=0.24)
    mat_inner = make_material("Lamp_GoldShadeInner", "#F59E0B", metallic=0.75, roughness=0.30, double_sided=True)
    mat_bulb = make_material(
        "Lamp_WarmBulb", "#FEF3C7", metallic=0.0, roughness=0.15,
        emission_hex="#FBBF24", emission_strength=4.0
    )

    # Weighted sleek circular base resting at y=0.0..0.026
    base_profile = [
        (0.095, 0.000),
        (0.095, 0.014),
        (0.088, 0.024),
        (0.032, 0.028),
    ]
    base_bm = bm_lathe(base_profile, segs=24, cap_bottom=True, cap_top=True)

    # Articulated twin-strut lower arm (sweeping slightly back to z=-0.095, y=0.225)
    # and upper arm sweeping forward to (z=+0.055, y=0.398)
    p_base = Vector((0.0, 0.028, -0.020))
    p_elbow = Vector((0.0, 0.228, -0.102))
    p_wrist = Vector((0.0, 0.395, 0.048))

    arm_bms = [
        base_bm,
        bm_tube_curve([(p_base.x - 0.013, p_base.y, p_base.z), (p_elbow.x - 0.013, p_elbow.y, p_elbow.z)], 0.007, ring_segs=8),
        bm_tube_curve([(p_base.x + 0.013, p_base.y, p_base.z), (p_elbow.x + 0.013, p_elbow.y, p_elbow.z)], 0.007, ring_segs=8),
        bm_tube_curve([tuple(p_elbow), tuple(p_wrist)], 0.009, ring_segs=10),
    ]

    # Spun-metal bell lampshade angled forward-downward toward +Z (negative X rot tilts -Y mouth toward +Z!)
    shade_tilt = math.radians(-38.0)
    shade_rot = (shade_tilt, 0.0, 0.0)
    # Place shade neck neatly at p_wrist, body extending forward-downward along rotated -Y
    axis_down = Vector((0.0, -math.cos(shade_tilt), math.sin(-shade_tilt)))  # (0, -cos38, +sin38)
    shade_center_v = p_wrist + axis_down * 0.056
    shade_center = tuple(shade_center_v)
    shade_outer_profile = [
        (0.088, -0.068),
        (0.072, -0.022),
        (0.042, 0.028),
        (0.025, 0.052),
        (0.020, 0.062),
    ]
    shade_outer = bm_lathe(shade_outer_profile, segs=22, center=shade_center, rot=shade_rot, cap_bottom=False, cap_top=True)
    arm_bms.append(shade_outer)
    objs.append(create_object_from_bmesh_yup("Lamp_BodyAndShade", bm_merge(arm_bms), mat_dark, smooth=True))

    # Warm reflective inner shade cone
    shade_inner_profile = [
        (0.084, -0.067),
        (0.067, -0.022),
        (0.036, 0.024),
    ]
    shade_inner = bm_lathe(shade_inner_profile, segs=20, center=shade_center, rot=shade_rot, cap_bottom=False, cap_top=True)
    objs.append(create_object_from_bmesh_yup("Lamp_ShadeInner", shade_inner, mat_inner, smooth=True))

    # Brushed brass pivot joints + switch button on base
    brass_bms = [
        bm_cylinder(tuple(p_base), 0.016, 0.016, 0.042, segs=12, rot=(0.0, 0.0, math.pi / 2.0)),
        bm_cylinder(tuple(p_elbow), 0.018, 0.018, 0.046, segs=12, rot=(0.0, 0.0, math.pi / 2.0)),
        bm_cylinder(tuple(p_wrist), 0.014, 0.014, 0.034, segs=12, rot=(0.0, 0.0, math.pi / 2.0)),
        bm_cylinder((0.0, 0.025, 0.052), 0.012, 0.011, 0.010, segs=12),
    ]
    objs.append(create_object_from_bmesh_yup("Lamp_BrassJoints", bm_merge(brass_bms), mat_brass, smooth=True))

    # Glowing warm emissive LED bulb visibly glowing inside the forward-facing shade mouth
    bulb_pos = tuple(shade_center_v + axis_down * 0.032)
    bulb_bm = bm_sphere(bulb_pos, 0.033, u_segs=14, v_segs=10, scale=(1.0, 1.12, 1.0), rot=shade_rot)
    objs.append(create_object_from_bmesh_yup("Lamp_EmissiveBulb", bulb_bm, mat_bulb, smooth=True))

    out = PROPS_DIR / "desk_lamp.glb"
    export_selected_glb(objs, out, ground_y0=True)
    return out


def build_trophy() -> Path:
    reset_scene()
    objs: List[bpy.types.Object] = []

    mat_wood = make_material("Trophy_WalnutPlinth", "#3B2314", metallic=0.05, roughness=0.46, coat_weight=0.25)
    mat_gold = make_material("Trophy_PolishedGold", "#FACC15", metallic=0.92, roughness=0.17, coat_weight=0.35)
    mat_plaque = make_material("Trophy_BrassPlaque", "#F59E0B", metallic=0.90, roughness=0.22)

    # Stepped dark walnut wooden plinth resting flush at y=0.0..0.095
    wood_bms = [
        bm_box((0.0, 0.014, 0.0), (0.155, 0.028, 0.155), bevel=0.005),
        bm_box((0.0, 0.056, 0.0), (0.130, 0.060, 0.130), bevel=0.005),
        bm_box((0.0, 0.090, 0.0), (0.112, 0.012, 0.112), bevel=0.003),
    ]
    objs.append(create_object_from_bmesh_yup("Trophy_WoodPlinth", bm_merge(wood_bms), mat_wood, smooth=False))

    # Engraved front brass nameplate on +Z side of plinth
    plaque_bm = bm_box((0.0, 0.056, 0.067), (0.088, 0.036, 0.006), bevel=0.0015)
    objs.append(create_object_from_bmesh_yup("Trophy_NamePlaque", plaque_bm, mat_plaque, smooth=False))

    # Turned classical golden trophy chalice (pedestal stem + flared hollow cup up to y=0.355)
    cup_profile = [
        (0.050, 0.095),
        (0.044, 0.108),
        (0.022, 0.125),
        (0.016, 0.152),
        (0.026, 0.166),  # decorative stem collar knop
        (0.018, 0.180),
        (0.042, 0.198),
        (0.068, 0.235),
        (0.080, 0.285),
        (0.088, 0.342),
        (0.092, 0.354),  # flared rim lip
        (0.082, 0.354),
        (0.072, 0.280),
        (0.048, 0.220),
        (0.008, 0.205),
    ]
    gold_bms = [bm_lathe(cup_profile, segs=24, cap_bottom=True, cap_top=True)]

    # Twin sweeping C-curve royal trophy handles
    for side in (-1, 1):
        h_pts = [
            (0.083 * side, 0.330, 0.0),
            (0.128 * side, 0.335, 0.0),
            (0.140 * side, 0.295, 0.0),
            (0.125 * side, 0.245, 0.0),
            (0.095 * side, 0.218, 0.0),
            (0.058 * side, 0.215, 0.0),
        ]
        gold_bms.append(bm_tube_curve(h_pts, [0.009, 0.010, 0.010, 0.009, 0.008, 0.008], ring_segs=8))

    # Subtle emblem medallion on the +Z belly of the cup
    gold_bms.append(bm_octahedron((0.0, 0.275, 0.080), 0.022, scale=(1.0, 1.0, 0.35)))

    objs.append(create_object_from_bmesh_yup("Trophy_GoldCup", bm_merge(gold_bms), mat_gold, smooth=True))

    out = PROPS_DIR / "trophy.glb"
    export_selected_glb(objs, out, ground_y0=True)
    return out


def build_espresso_machine() -> Path:
    reset_scene()
    objs: List[bpy.types.Object] = []

    mat_red = make_material("Espresso_RetroRed", "#C83232", metallic=0.24, roughness=0.24, coat_weight=0.55)
    mat_chrome = make_material("Espresso_Chrome", "#E2E8F0", metallic=0.92, roughness=0.18)
    mat_dark = make_material("Espresso_Charcoal", "#1E293B", metallic=0.20, roughness=0.52)
    mat_wood = make_material("Espresso_Walnut", "#78350F", metallic=0.0, roughness=0.55)
    mat_ceramic = make_material("Espresso_Ceramic", "#F8FAFC", metallic=0.02, roughness=0.25, coat_weight=0.4)
    mat_coffee = make_material("Espresso_Crema", "#5C3317", metallic=0.0, roughness=0.35)
    mat_led = make_material(
        "Espresso_PowerLED", "#10B981", metallic=0.0, roughness=0.2,
        emission_hex="#10B981", emission_strength=2.5
    )

    # Shift machine slightly left (x=-0.075) and place 2nd serving cup on right tray (x=+0.215)
    # so overall width is ~0.55m and height is ~0.48m!
    mx = -0.070

    # Rubber feet + charcoal drip tray & back panel
    dark_bms = [
        bm_cylinder((mx - 0.15, 0.008, -0.13), 0.020, 0.020, 0.016, segs=10),
        bm_cylinder((mx + 0.15, 0.008, -0.13), 0.020, 0.020, 0.016, segs=10),
        bm_cylinder((mx - 0.15, 0.008, 0.13), 0.020, 0.020, 0.016, segs=10),
        bm_cylinder((mx + 0.15, 0.008, 0.13), 0.020, 0.020, 0.016, segs=10),
        bm_box((mx, 0.042, 0.085), (0.35, 0.052, 0.145), bevel=0.008),
        bm_box((mx, 0.210, -0.035), (0.33, 0.270, 0.18), bevel=0.010),
    ]
    objs.append(create_object_from_bmesh_yup("Espresso_ChassisDark", bm_merge(dark_bms), mat_dark, smooth=False))

    # Retro-modern sculpted crimson-red side panels & upper boiler hood (y=0.016..0.425)
    red_bms = [
        bm_box((mx - 0.165, 0.215, -0.020), (0.048, 0.395, 0.310), bevel=0.014, bevel_segs=2),
        bm_box((mx + 0.165, 0.215, -0.020), (0.048, 0.395, 0.310), bevel=0.014, bevel_segs=2),
        bm_box((mx, 0.365, 0.020), (0.365, 0.120, 0.305), bevel=0.018, bevel_segs=2),
        bm_box((mx, 0.220, -0.155), (0.355, 0.380, 0.042), bevel=0.014, bevel_segs=2),
    ]
    objs.append(create_object_from_bmesh_yup("Espresso_RedBody", bm_merge(red_bms), mat_red, smooth=True))

    # Brushed chrome front backsplash, drip grate, dual brew heads, steam wand, top cup rail
    chrome_bms = [
        bm_box((mx, 0.195, 0.052), (0.310, 0.245, 0.018), bevel=0.004),
        bm_box((mx, 0.070, 0.105), (0.330, 0.010, 0.125), bevel=0.003),
        # Dual brew group heads
        bm_cylinder((mx - 0.075, 0.282, 0.112), 0.042, 0.046, 0.052, segs=16, bevel_caps=0.005),
        bm_cylinder((mx + 0.075, 0.282, 0.112), 0.042, 0.046, 0.052, segs=16, bevel_caps=0.005),
        # Pressure gauge bezel
        bm_cylinder((mx, 0.368, 0.175), 0.032, 0.032, 0.018, segs=16, rot=(math.pi / 2.0, 0.0, 0.0)),
        # Steam wand pipe on right side
        bm_tube_curve(
            [
                (mx + 0.145, 0.305, 0.135),
                (mx + 0.168, 0.265, 0.162),
                (mx + 0.175, 0.175, 0.172),
                (mx + 0.165, 0.130, 0.180),
            ],
            0.0065,
            ring_segs=8,
        ),
        # Chrome top cup-warmer guard rails (y=0.425..0.468)
        bm_tube_curve(
            [
                (mx - 0.160, 0.455, 0.120),
                (mx - 0.160, 0.455, -0.140),
                (mx + 0.160, 0.455, -0.140),
                (mx + 0.160, 0.455, 0.120),
            ],
            0.006,
            ring_segs=8,
        ),
        bm_cylinder((mx - 0.160, 0.438, 0.115), 0.007, 0.007, 0.038, segs=8),
        bm_cylinder((mx + 0.160, 0.438, 0.115), 0.007, 0.007, 0.038, segs=8),
        bm_cylinder((mx - 0.160, 0.438, -0.135), 0.007, 0.007, 0.038, segs=8),
        bm_cylinder((mx + 0.160, 0.438, -0.135), 0.007, 0.007, 0.038, segs=8),
    ]
    objs.append(create_object_from_bmesh_yup("Espresso_ChromeParts", bm_merge(chrome_bms), mat_chrome, smooth=True))

    # Walnut wooden portafilter handles + side serving coaster board
    wood_bms = [
        bm_cylinder((mx - 0.075, 0.252, 0.185), 0.011, 0.015, 0.095, segs=10, rot=(math.radians(82.0), 0.0, 0.0)),
        bm_cylinder((mx + 0.075, 0.252, 0.185), 0.011, 0.015, 0.095, segs=10, rot=(math.radians(82.0), 0.0, 0.0)),
        # Small wooden cafe tray on right (extends model cleanly to x=+0.275, total width 0.55m!)
        bm_box((0.205, 0.010, 0.045), (0.140, 0.020, 0.155), bevel=0.006),
    ]
    objs.append(create_object_from_bmesh_yup("Espresso_WoodHandlesAndTray", bm_merge(wood_bms), mat_wood, smooth=True))

    # Glowing emerald power LED
    led_bm = bm_sphere((mx - 0.115, 0.368, 0.176), 0.009, u_segs=10, v_segs=8)
    objs.append(create_object_from_bmesh_yup("Espresso_PowerLED", led_bm, mat_led, smooth=True))

    def make_cup(cx: float, cy: float, cz: float, scale: float = 1.0, inverted: bool = False) -> Tuple[bmesh.types.BMesh, Optional[bmesh.types.BMesh]]:
        prof = [
            (0.028 * scale, 0.000),
            (0.038 * scale, 0.030 * scale),
            (0.042 * scale, 0.072 * scale),
            (0.037 * scale, 0.072 * scale),
            (0.032 * scale, 0.014 * scale),
        ]
        rot = (math.pi, 0.0, 0.0) if inverted else (0.0, 0.0, 0.0)
        y_pos = cy + 0.072 * scale if inverted else cy
        cup = bm_lathe(prof, segs=16, center=(cx, y_pos, cz), rot=rot, cap_bottom=True, cap_top=True)
        # Cup ear handle
        hy = cy + 0.038 * scale
        handle = bm_torus(
            (cx + 0.040 * scale, hy, cz),
            0.018 * scale,
            0.0055 * scale,
            major_segs=12,
            minor_segs=6,
            arc_start=-math.pi * 0.55,
            arc_end=math.pi * 0.55,
            plane="XY",
        )
        cup_full = bm_merge([cup, handle])
        coffee = None
        if not inverted:
            coffee = bm_cylinder((cx, cy + 0.060 * scale, cz), 0.036 * scale, 0.036 * scale, 0.006, segs=14)
        return cup_full, coffee

    # 2 active espresso/latte cups (1 brewing on drip tray, 1 served on right wood tray) + 1 warming on top!
    ceramic_bms: List[bmesh.types.BMesh] = [
        # White gauge face disc
        bm_cylinder((mx, 0.368, 0.181), 0.025, 0.025, 0.006, segs=16, rot=(math.pi / 2.0, 0.0, 0.0)),
        # Saucer under right-side cup
        bm_cylinder((0.205, 0.024, 0.045), 0.042, 0.058, 0.010, segs=16),
    ]
    coffee_bms: List[bmesh.types.BMesh] = []

    c1, f1 = make_cup(mx - 0.075, 0.075, 0.112, scale=1.05, inverted=False)
    c2, f2 = make_cup(0.205, 0.028, 0.045, scale=1.18, inverted=False)
    c3, _ = make_cup(mx - 0.060, 0.425, -0.025, scale=0.78, inverted=True)  # reaches y≈0.481!
    ceramic_bms.extend([c1, c2, c3])
    if f1:
        coffee_bms.append(f1)
    if f2:
        coffee_bms.append(f2)

    objs.append(create_object_from_bmesh_yup("Espresso_CupsCeramic", bm_merge(ceramic_bms), mat_ceramic, smooth=True))
    objs.append(create_object_from_bmesh_yup("Espresso_CoffeeCrema", bm_merge(coffee_bms), mat_coffee, smooth=True))

    out = PROPS_DIR / "espresso_machine.glb"
    export_selected_glb(objs, out, ground_y0=True)
    return out


def build_bookshelf_decor() -> Path:
    reset_scene()
    objs: List[bpy.types.Object] = []

    mat_wood = make_material("Decor_WalnutBase", "#4A2E1B", metallic=0.05, roughness=0.48)
    mat_brass = make_material("Decor_BrassArc", "#EAB308", metallic=0.90, roughness=0.22)
    mat_ocean = make_material("Decor_GlobeOcean", "#0369A1", metallic=0.08, roughness=0.30, coat_weight=0.4)
    mat_land = make_material("Decor_GlobeLand", "#22C55E", metallic=0.0, roughness=0.62)
    mat_pages = make_material("Decor_BookPages", "#FEF9C3", metallic=0.0, roughness=0.86)
    mat_b1 = make_material("Decor_BookIndigo", "#4F46E5", metallic=0.04, roughness=0.62)
    mat_b2 = make_material("Decor_BookAmber", "#D97706", metallic=0.04, roughness=0.62)
    mat_b3 = make_material("Decor_BookCrimson", "#E11D48", metallic=0.04, roughness=0.62)
    mat_b4 = make_material("Decor_BookEmerald", "#059669", metallic=0.04, roughness=0.62)

    # --- Right side (x=+0.115): Mini Decorative Desk Globe (total height ~0.36m) ---
    gx, gz = 0.115, 0.0
    base_profile = [
        (0.068, 0.000),
        (0.066, 0.014),
        (0.045, 0.026),
        (0.018, 0.038),
    ]
    objs.append(
        create_object_from_bmesh_yup(
            "Decor_GlobeWoodBase",
            bm_lathe(base_profile, segs=20, center=(gx, 0.0, gz), cap_bottom=True, cap_top=True),
            mat_wood,
            smooth=True,
        )
    )

    globe_cy = 0.215
    globe_r = 0.112
    tilt = math.radians(23.5)

    # Brass stem + curved meridian semicircle arc + axial pins (reaches top ~0.358m)
    brass_bms = [
        bm_cylinder((gx, 0.068, gz), 0.010, 0.010, 0.064, segs=12),
        bm_torus(
            (gx, globe_cy, gz),
            globe_r + 0.020,
            0.0085,
            major_segs=24,
            minor_segs=8,
            arc_start=-math.pi * 0.52,
            arc_end=math.pi * 0.52,
            plane="XY",
            rot=(0.0, 0.0, tilt),
        ),
        # Polar axis rod piercing meridian
        bm_cylinder((gx, globe_cy, gz), 0.0055, 0.0055, (globe_r + 0.026) * 2.0, segs=8, rot=(0.0, 0.0, tilt)),
    ]
    objs.append(create_object_from_bmesh_yup("Decor_GlobeBrassMeridian", bm_merge(brass_bms), mat_brass, smooth=True))

    # Ocean sphere
    ocean_bm = bm_sphere((gx, globe_cy, gz), globe_r, u_segs=22, v_segs=14, rot=(0.0, 0.0, tilt))
    objs.append(create_object_from_bmesh_yup("Decor_GlobeOcean", ocean_bm, mat_ocean, smooth=True))

    # Stylized flush embossed emerald landmass continents wrapped closely onto the globe sphere
    land_patches = [
        # (lat_deg, lon_deg, tang_w, tang_h)
        (26, 20, 0.056, 0.042),    # Eurasia
        (8, -72, 0.038, 0.052),    # South/Central America
        (-16, 24, 0.036, 0.044),   # Africa
        (-28, 130, 0.034, 0.026),  # Australia
        (42, -100, 0.046, 0.032),  # North America
    ]
    land_bms: List[bmesh.types.BMesh] = []
    tilt_m = make_transform_yup((gx, globe_cy, gz), (0.0, 0.0, tilt))
    for lat_d, lon_d, tw, th in land_patches:
        lat, lon = math.radians(lat_d), math.radians(lon_d)
        normal = Vector((math.cos(lat) * math.cos(lon), math.sin(lat), math.cos(lat) * math.sin(lon))).normalized()
        # Build flat-disc spheroid oriented along surface normal so it rises only ~4mm above ocean!
        rot_q = Vector((0.0, 1.0, 0.0)).rotation_difference(normal).to_matrix().to_4x4()
        blob = bm_sphere((0.0, 0.0, 0.0), 1.0, u_segs=10, v_segs=6, scale=(tw, 0.011, th))
        local_m = Matrix.Translation(normal * (globe_r - 0.005)) @ rot_q
        bmesh.ops.transform(blob, matrix=tilt_m @ local_m, verts=blob.verts)
        land_bms.append(blob)
    objs.append(create_object_from_bmesh_yup("Decor_GlobeContinents", bm_merge(land_bms), mat_land, smooth=True))

    # --- Left side (x=-0.115): Colorful Stacked & Upright Hardcover Books ---
    pages_bms: List[bmesh.types.BMesh] = []

    def add_book(
        name: str,
        center: Tuple[float, float, float],
        size: Tuple[float, float, float],  # (width_x, thickness_y, depth_z)
        yaw_deg: float,
        mat: bpy.types.Material,
        roll_deg: float = 0.0,
    ) -> None:
        w, h, d = size
        rot = (0.0, math.radians(yaw_deg), math.radians(roll_deg))
        # Spine + top cover + bottom cover (leaving recessed cream pages visible on 3 sides!)
        cover_t = 0.006
        bms = [
            bm_box((0.0, h * 0.5 - cover_t * 0.5, 0.0), (w, cover_t, d), bevel=0.0015, bevel_segs=1),
            bm_box((0.0, -h * 0.5 + cover_t * 0.5, 0.0), (w, cover_t, d), bevel=0.0015, bevel_segs=1),
            bm_box((0.0, 0.0, d * 0.5 - cover_t * 0.5), (w, h, cover_t), bevel=0.0015, bevel_segs=1),
        ]
        cover_bm = bm_merge(bms)
        page_bm = bm_box((0.0, 0.0, -0.004), (w - 0.012, h - cover_t * 1.8, d - 0.012))

        xform = make_transform_yup(center, rot)
        bmesh.ops.transform(cover_bm, matrix=xform, verts=cover_bm.verts)
        bmesh.ops.transform(page_bm, matrix=xform, verts=page_bm.verts)

        objs.append(create_object_from_bmesh_yup(name, cover_bm, mat, smooth=False))
        pages_bms.append(page_bm)

    # 3 neatly stacked horizontal hardcover books (resting at y=0.0)
    add_book("Decor_BookBottom", (-0.115, 0.020, 0.005), (0.185, 0.040, 0.135), 4.0, mat_b1)
    add_book("Decor_BookMiddle", (-0.118, 0.057, 0.002), (0.170, 0.034, 0.125), -7.0, mat_b2)
    add_book("Decor_BookTop", (-0.112, 0.089, 0.008), (0.152, 0.030, 0.112), 11.0, mat_b4)

    # 1 upright accent book propped playfully leaning INWARD against the horizontal stack
    add_book("Decor_BookUpright", (-0.232, 0.098, 0.000), (0.190, 0.034, 0.132), 0.0, mat_b3, roll_deg=-78.0)

    objs.append(create_object_from_bmesh_yup("Decor_BookPages", bm_merge(pages_bms), mat_pages, smooth=False))

    out = PROPS_DIR / "bookshelf_decor.glb"
    export_selected_glb(objs, out, ground_y0=True)
    return out


def build_beanbag() -> Path:
    reset_scene()
    objs: List[bpy.types.Object] = []

    mat_fabric = make_material("Beanbag_IndigoFabric", "#5B5BD6", metallic=0.02, roughness=0.84)
    mat_piping = make_material("Beanbag_CreamPiping", "#F1F5F9", metallic=0.0, roughness=0.72)
    mat_tag = make_material("Beanbag_LeatherTag", "#B45309", metallic=0.04, roughness=0.58)

    # Sculpted pear-drop cozy lounge beanbag chair:
    # diameter ~0.90m (radius 0.45m), flat grounded bottom at y=0.0,
    # cozy indented seat cushion facing +Z (y≈0.26), plump backrest rising at -Z up to y=0.52m!
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=26, v_segments=16, radius=1.0)
    # Rotate poles from Blender Z to Y-up
    bmesh.ops.rotate(bm, matrix=Matrix.Rotation(math.pi / 2.0, 3, "X"), verts=bm.verts)

    for v in bm.verts:
        nx, ny, nz = v.co.x, v.co.y, v.co.z  # unit sphere coords in Y-up
        # Base horizontal radius & plump lower belly
        r_horiz = 0.448
        # Slightly wider near lower-middle, gently tapered near top
        belly = 1.0 + 0.06 * math.exp(-((ny + 0.25) ** 2) * 4.5) - 0.16 * max(0.0, ny) ** 1.4
        x = nx * r_horiz * belly
        z = nz * r_horiz * belly

        # Vertical height mapping: bottom clamped smoothly to y=0.0
        if ny < -0.58:
            # Ground contact base flattening smoothly to y=0
            t_flat = (ny + 1.0) / 0.42  # 0 at bottom pole, 1 at ny=-0.58
            y = 0.032 * (t_flat ** 1.6)
        else:
            # Smooth rise from y=0.032 up to base dome height 0.36
            t_up = (ny + 0.58) / 1.58  # 0..1
            y = 0.032 + 0.345 * (t_up ** 0.85)

        # Backrest bolster mound rising on the -Z side (up to y ~ 0.52m!)
        back_factor = max(0.0, -nz) * max(0.0, (ny + 0.30) / 1.30)
        y += 0.235 * (back_factor ** 1.15)
        z -= 0.045 * (back_factor ** 1.35)

        # Cozy front seat indentation pocket on the +Z top side so avatars sit snugly!
        front_seat = max(0.0, nz + 0.22) * max(0.0, ny - 0.08) * math.exp(-(nx * nx) * 2.4)
        y -= 0.125 * front_seat

        # Subtle organic fabric puff/creases (6 soft radial beanbag panels)
        ang = math.atan2(nz, nx)
        panel_puff = 0.010 * abs(math.sin(ang * 3.0)) * (1.0 - abs(ny) * 0.65)
        radial_len = math.hypot(x, z)
        if radial_len > 1e-4:
            x += (x / radial_len) * panel_puff
            z += (z / radial_len) * panel_puff

        v.co = Vector((x, max(0.0, y), z))

    # Normalize exact floor contact y_min == 0.0 and find actual crest vertex for handle attachment
    min_y = min(v.co.y for v in bm.verts)
    for v in bm.verts:
        v.co.y -= min_y

    # Measure exact highest back-crest point and waist perimeter so handle & piping sit 100% flush!
    crest_v = max(bm.verts, key=lambda v: v.co.y - abs(v.co.x) * 2.0)
    cy_top, cz_top = crest_v.co.y, crest_v.co.z

    objs.append(create_object_from_bmesh_yup("Beanbag_Body", bm, mat_fabric, smooth=True))

    # Decorative cream stitched piping seam visibly hugging the outer waist contour
    seam_pts = []
    for i in range(29):
        ang = (2.0 * math.pi * i) / 28.0
        ca, sa = math.cos(ang), math.sin(ang)
        r_s = 0.474 + 0.008 * abs(math.sin(ang * 3.0))
        y_s = 0.165 + 0.042 * max(0.0, -sa)
        seam_pts.append((r_s * ca, y_s, r_s * sa))
    piping_bm = bm_tube_curve(seam_pts, 0.010, ring_segs=6, cap_start=False, cap_end=False)
    objs.append(create_object_from_bmesh_yup("Beanbag_Piping", piping_bm, mat_piping, smooth=True))

    # Cute cognac leather top-back grab loop handle anchored cleanly INTO the backrest crest
    tag_pts = [
        (-0.042, cy_top - 0.032, cz_top + 0.010),
        (-0.034, cy_top + 0.018, cz_top - 0.012),
        (0.000, cy_top + 0.028, cz_top - 0.018),
        (0.034, cy_top + 0.018, cz_top - 0.012),
        (0.042, cy_top - 0.032, cz_top + 0.010),
    ]
    tag_bm = bm_tube_curve(tag_pts, 0.011, ring_segs=6, aspect=(1.4, 0.55))
    objs.append(create_object_from_bmesh_yup("Beanbag_LeatherHandle", tag_bm, mat_tag, smooth=True))

    out = PROPS_DIR / "beanbag.glb"
    export_selected_glb(objs, out, ground_y0=True)
    return out


# ===========================================================================
# Verification (Header, glTF 2.0 JSON, Bounds, Triangles, File Size < 120 KB)
# ===========================================================================
def verify_glb(filepath: Path, is_prop: bool, expected_meshes: int = 1) -> dict:
    assert filepath.exists(), f"Missing GLB: {filepath}"
    data = filepath.read_bytes()
    size = len(data)
    assert size > 20, f"GLB too small: {filepath}"
    assert size < MAX_FILE_BYTES, f"GLB exceeds 120 KB ({size} bytes): {filepath}"

    magic, version, total_len = struct.unpack("<4sII", data[:12])
    assert magic == b"glTF", f"Bad GLB magic header {magic!r} in {filepath}"
    assert version == 2, f"Unexpected glTF version {version} in {filepath}"
    assert total_len == size, f"GLB length mismatch ({total_len} != {size}) in {filepath}"

    chunk_len, chunk_type = struct.unpack("<II", data[12:20])
    assert chunk_type == 0x4E4F534A, f"First chunk is not JSON in {filepath}"
    gltf = json.loads(data[20 : 20 + chunk_len].decode("utf-8"))

    ext_req = gltf.get("extensionsRequired", [])
    assert not ext_req, f"Unexpected required extensions {ext_req} in {filepath}"

    accessors = gltf.get("accessors", [])
    meshes = gltf.get("meshes", [])
    materials = gltf.get("materials", [])
    nodes = gltf.get("nodes", [])
    assert len(meshes) >= expected_meshes, f"Expected >= {expected_meshes} meshes in {filepath}, got {len(meshes)}"
    assert len(materials) > 0, f"No materials embedded in {filepath}"

    bmin = [float("inf"), float("inf"), float("inf")]
    bmax = [float("-inf"), float("-inf"), float("-inf")]
    total_verts = 0
    total_tris = 0

    for mesh in meshes:
        for prim in mesh.get("primitives", []):
            pos_idx = prim.get("attributes", {}).get("POSITION")
            if pos_idx is not None:
                acc = accessors[pos_idx]
                total_verts += acc.get("count", 0)
                if "min" in acc and "max" in acc:
                    for k in range(3):
                        bmin[k] = min(bmin[k], acc["min"][k])
                        bmax[k] = max(bmax[k], acc["max"][k])
            idx_idx = prim.get("indices")
            if idx_idx is not None:
                total_tris += accessors[idx_idx].get("count", 0) // 3
            elif pos_idx is not None:
                total_tris += accessors[pos_idx].get("count", 0) // 3

    # Verify props rest cleanly at exact y == 0
    if is_prop:
        assert abs(bmin[1]) < 0.002, f"Prop {filepath.name} does not rest on y=0 (min_y={bmin[1]:.4f})"

    return {
        "file": str(filepath.relative_to(PROJECT_ROOT)).replace("\\", "/"),
        "bytes": size,
        "kb": round(size / 1024.0, 2),
        "nodes": len(nodes),
        "meshes": len(meshes),
        "materials": len(materials),
        "verts": total_verts,
        "tris": total_tris,
        "min": [round(v, 3) for v in bmin],
        "max": [round(v, 3) for v in bmax],
        "size": [round(bmax[k] - bmin[k], 3) for k in range(3)],
    }


def main() -> None:
    ACCESSORIES_DIR.mkdir(parents=True, exist_ok=True)
    PROPS_DIR.mkdir(parents=True, exist_ok=True)

    accessory_builders = [
        build_crown,
        build_cat_ears,
        build_vr_headset,
        build_wizard_hat,
        build_halo,
        build_sunglasses,
        build_backpack,
        build_headphones_pro,
        build_cap_pro,
    ]

    prop_builders = [
        build_potted_monstera,
        build_desk_lamp,
        build_trophy,
        build_espresso_machine,
        build_bookshelf_decor,
        build_beanbag,
    ]

    results = []
    for fn in accessory_builders:
        path = fn()
        expected = len(bpy.context.scene.objects)
        results.append(verify_glb(path, is_prop=False, expected_meshes=expected))

    for fn in prop_builders:
        path = fn()
        expected = len(bpy.context.scene.objects)
        results.append(verify_glb(path, is_prop=True, expected_meshes=expected))

    print("\n=== WorkSpace Town Blender GLB Asset Manifest ===")
    print(f"{'File':52} | {'Size':>8} | {'Tris':>5} | {'Mats':>4} | {'BBox Min (X,Y,Z)':23} | {'BBox Max (X,Y,Z)':23} | {'Extent (W,H,D)'}")
    print("-" * 150)
    total_bytes = 0
    for r in results:
        total_bytes += r["bytes"]
        print(
            f"{r['file']:52} | {r['kb']:5.1f} KB | {r['tris']:5d} | {r['materials']:4d} | "
            f"{str(r['min']):23} | {str(r['max']):23} | {r['size']}"
        )
    print("-" * 150)
    print(f"Generated & verified {len(results)} GLB models ({total_bytes / 1024.0:.1f} KB total, all < 120 KB, valid glTF 2.0 Y-up).")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        traceback.print_exc()
        sys.exit(1)
