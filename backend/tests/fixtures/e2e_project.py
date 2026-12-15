"""Fixture project for the Playwright end-to-end tests. Not part of the application.

    uv run python -m tests.fixtures.e2e_project

Reads the usual ORGANUM_* settings: the Playwright config points them at an isolated data
folder, never at the real one. Every fixture account gets the password from
ORGANUM_E2E_PASSWORD, or a random one; it is written to ``<data>/e2e-credentials.json``
(git-ignored, readable by the owner only) for the tests to read.
"""

from __future__ import annotations

import asyncio
import json
import os
import secrets
import shutil
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

from PIL import Image, ImageDraw
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.project_defaults import project_defaults
from app.core.project_registry import ProjectRegistry
from app.core.settings import Settings, get_settings
from app.db.app_migrations import upgrade_app_db
from app.db.session import create_engine_and_sessionmaker
from app.formats.registry import build_default_registry
from app.models.identity import Account, ProjectMember, ProjectStudio, Studio
from app.models.project_db import Department, Entity, EntityDepartment, Product, Task
from app.models.tasks import (
    DependencyTemplate,
    EntityLink,
    TaskComment,
    TaskDependency,
    TaskEvent,
    TaskReview,
    TimeLog,
)
from app.models.user import (
    LinkedStudio,
    Role,
    StudioDepartment,
    TaskAssignment,
    TaskShare,
    User,
    UserDepartment,
    VersionShare,
)
from app.services.auth_service import hash_password, validate_password
from app.services.entity_service import replace_entity_data, set_entity_tags
from app.services.identity_service import UNUSABLE_PASSWORD, account_for_local
from app.services.permissions import sync_user_project_index
from app.services.studio_sync import sync_project_studios
from tests.fixtures import e2e_costs
from tests.fixtures.media import (
    write_data,
    write_edl,
    write_gltf,
    write_images,
    write_mp4,
    write_obj_and_mtl,
    write_oiio_assets,
    write_pdf,
    write_usda,
    write_wav,
)

PROJECT_NAME = "ORGANUM Demo"
CREDENTIALS_FILE = "e2e-credentials.json"
COMPLETE_MARKER = ".e2e-fixture-complete"
# Only ever touches a data folder inside a folder with this name (frontend/.e2e-root).
E2E_FOLDER = ".e2e-root"


async def seed_accounts(app_db: AsyncSession, project_uuid: str, db: AsyncSession) -> None:
    """Global accounts for the fixture users, trusting the roles written above (Admin included)."""
    for user, role in (await db.execute(select(User, Role.name).join(Role))).all():
        if user.password_hash == UNUSABLE_PASSWORD or await account_for_local(app_db, user):
            continue
        account = Account(
            username=user.username,
            password_hash=user.password_hash,
            display_name=user.full_name,
            email=user.email,
            role=role,
        )
        app_db.add(account)
        await app_db.flush()
        app_db.add(
            ProjectMember(project_uuid=project_uuid, account_id=account.id, extra_permissions={})
        )
    await app_db.flush()


def project_root(settings: Settings) -> Path:
    return (settings.projects_root / "e2e_project").resolve()


def data_dir(settings: Settings) -> Path:
    return Path(settings.app_db_url.split("///", 1)[1]).parent


def _in_e2e_folder(path: Path) -> bool:
    resolved = path.resolve()
    return E2E_FOLDER in {resolved.name, *(parent.name for parent in resolved.parents)}


def check_isolated(settings: Settings) -> None:
    """Refuse to run on anything but the test folder: it resets every account's password."""
    if not (_in_e2e_folder(data_dir(settings)) and _in_e2e_folder(settings.projects_root)):
        raise SystemExit(
            f"Refusing to run: ORGANUM_APP_DB_URL and ORGANUM_PROJECTS_ROOT must point inside a "
            f"'{E2E_FOLDER}' folder (the Playwright config does this), not at real data."
        )


async def build_project(settings: Settings, password: str) -> None:
    root = project_root(settings)
    project_json = root / "00_Pipeline" / "project.json"
    # A half-built fixture (interrupted run) is rebuilt from nothing.
    if data_dir(settings).exists():
        shutil.rmtree(data_dir(settings))
    data_dir(settings).mkdir(parents=True, exist_ok=True)
    app_engine, app_session_factory = create_engine_and_sessionmaker(settings.app_db_url)
    format_registry = build_default_registry()
    proj_registry = ProjectRegistry(settings, format_registry)

    try:
        await asyncio.to_thread(upgrade_app_db, settings.app_db_url)

        async with app_session_factory() as app_db:
            if not project_json.is_file():
                ctx = await proj_registry.create_project(
                    app_db,
                    path=root,
                    name=PROJECT_NAME,
                    starter_departments=project_defaults().starter_departments,
                )
            else:
                ctx, _ = await proj_registry.open_project(app_db, root)

        prod_root = ctx.production_dir
        hero = prod_root / "hero_robot"
        hero.mkdir(parents=True, exist_ok=True)
        (hero / ".entity.json").write_text(
            json.dumps({"uuid": str(uuid.uuid4()), "schema_version": 2}, indent=2),
            encoding="utf-8",
        )

        # Create entity task directories under products/v0001/ and scenefiles/
        task_dirs = {
            "model": hero / "Modeling" / "main" / "products" / "v0001",
            "lookdev": hero / "Lookdev" / "textures" / "products" / "v0001",
            "render": hero / "Lighting" / "beauty" / "products" / "v0001",
            "turntable": hero / "Animation" / "turntable" / "products" / "v0001",
            "audio": hero / "FX" / "audio" / "products" / "v0001",
            "edit": hero / "Compositing" / "edit" / "products" / "v0001",
            "data": hero / "Compositing" / "data" / "products" / "v0001",
            "doc": hero / "Modeling" / "brief" / "products" / "v0001",
        }
        for d in task_dirs.values():
            d.mkdir(parents=True, exist_ok=True)
            (d.parent / "master.json").write_text(
                json.dumps({"version": "v0001"}, indent=2), encoding="utf-8"
            )
            (d.parent.parent / "scenefiles").mkdir(parents=True, exist_ok=True)

        # Sample DCC scenefiles & work subfolder (live disk, not in DB)
        model_scene_dir = hero / "Modeling" / "main" / "scenefiles"
        (model_scene_dir / "robot_v001.hip").write_text(
            "# Demo Houdini placeholder scenefile\n", encoding="utf-8"
        )
        (model_scene_dir / "robot_lookdev.ma").write_text(
            "//Maya ASCII demo placeholder\n", encoding="utf-8"
        )
        (model_scene_dir / "robot_sculpt.blend").write_text(
            "# Demo Blender placeholder scenefile\n", encoding="utf-8"
        )
        (model_scene_dir / "work").mkdir(parents=True, exist_ok=True)
        (model_scene_dir / "work" / "notes.txt").write_text(
            "Modeling notes: bevel chassis plates and check UDIM seam.\n", encoding="utf-8"
        )
        ref_img = Image.new("RGB", (64, 64), (24, 34, 52))
        ImageDraw.Draw(ref_img).rectangle([8, 8, 56, 56], outline=(139, 92, 246), width=3)
        ref_img.save(model_scene_dir / "concept_ref.png")

        (hero / "Lighting" / "beauty" / "scenefiles" / "lighting_v001.hip").write_text(
            "# Demo Lighting Houdini scenefile\n", encoding="utf-8"
        )
        (hero / "Lighting" / "beauty" / "scenefiles" / "studio_slap.nk").write_text(
            "# Demo Nuke script\n", encoding="utf-8"
        )
        (hero / "Lookdev" / "textures" / "scenefiles" / "hero_robot_lookdev.hip").write_text(
            "# Demo Houdini placeholder scenefile\n", encoding="utf-8"
        )

        write_obj_and_mtl(task_dirs["model"])
        write_gltf(task_dirs["model"])
        write_usda(task_dirs["model"])
        write_images(task_dirs["render"])
        write_oiio_assets(task_dirs["lookdev"])
        write_wav(task_dirs["audio"] / "sfx.wav")
        write_data(task_dirs["data"])
        write_pdf(task_dirs["doc"] / "review_brief.pdf")
        write_edl(task_dirs["edit"] / "edit.edl")
        mp4_ok = write_mp4(task_dirs["turntable"] / "turntable.mp4")

        # Secondary grouped entity inside a plain folder (drone under props/)
        drone = prod_root / "props" / "hover_drone"
        (drone / "Modeling" / "main" / "products" / "v0001").mkdir(parents=True, exist_ok=True)
        (drone / "Modeling" / "main" / "scenefiles").mkdir(parents=True, exist_ok=True)
        (drone / "Modeling" / "main" / "scenefiles" / "drone_v001.ma").write_text(
            "//Maya ASCII drone\n", encoding="utf-8"
        )
        drone_id = uuid.uuid4()
        (drone / ".entity.json").write_text(
            json.dumps({"uuid": str(drone_id), "schema_version": 2}, indent=2),
            encoding="utf-8",
        )
        (drone / "Modeling" / "main" / "products" / "master.json").write_text(
            json.dumps({"version": "v0001"}, indent=2), encoding="utf-8"
        )
        write_obj_and_mtl(drone / "Modeling" / "main" / "products" / "v0001")

        # Linked prop (props/glasses) and shot (shots/sh010) for CR03 Phase 7B links & workflow
        glasses = prod_root / "props" / "glasses"
        (glasses / "Modeling" / "main" / "products" / "v0001").mkdir(parents=True, exist_ok=True)
        (glasses / "Modeling" / "main" / "scenefiles").mkdir(parents=True, exist_ok=True)
        glasses_id = uuid.uuid4()
        (glasses / ".entity.json").write_text(
            json.dumps({"uuid": str(glasses_id), "schema_version": 2}, indent=2),
            encoding="utf-8",
        )
        write_obj_and_mtl(glasses / "Modeling" / "main" / "products" / "v0001")

        sh010 = prod_root / "shots" / "sh010"
        for d_name, t_name in (("Rigging", "main"), ("Lookdev", "main"), ("Lighting", "main")):
            (sh010 / d_name / t_name / "products").mkdir(parents=True, exist_ok=True)
            (sh010 / d_name / t_name / "scenefiles").mkdir(parents=True, exist_ok=True)
        sh010_id = uuid.uuid4()
        (sh010 / ".entity.json").write_text(
            json.dumps({"uuid": str(sh010_id), "schema_version": 2}, indent=2),
            encoding="utf-8",
        )

        # Reconcile demo project into project.db and seed entity metadata/tags
        async with app_session_factory() as app_db:
            ctx, rep = await proj_registry.open_project(app_db, root)
            async with ctx.session_factory() as proj_db:
                hero_meta = json.loads((hero / ".entity.json").read_text(encoding="utf-8"))
                hero_ent = await proj_db.get(Entity, uuid.UUID(str(hero_meta["uuid"])))
                if hero_ent is not None:
                    hero_ent.entity_type = "Character"
                    hero_ent.description = "Primary bipedal mechanical hero character."
                    await set_entity_tags(proj_db, hero_ent.id, ["hero", "biped", "mech"])
                    await replace_entity_data(
                        proj_db,
                        hero_ent.id,
                        [
                            ("polycount", "int", "42800"),
                            ("rig_version", "str", "v04"),
                            ("scale_cm", "float", "185.0"),
                            ("approved", "bool", "false"),
                        ],
                    )
                drone_ent = await proj_db.get(Entity, drone_id)
                if drone_ent is not None:
                    drone_ent.entity_type = "Prop"
                    drone_ent.description = "Autonomous hover scout drone."
                    await set_entity_tags(proj_db, drone_ent.id, ["prop", "drone"])
                    await replace_entity_data(
                        proj_db,
                        drone_ent.id,
                        [("scale_cm", "float", "62.5")],
                    )
                glasses_ent = await proj_db.get(Entity, glasses_id)
                if glasses_ent is not None:
                    glasses_ent.entity_type = "Prop"
                    glasses_ent.description = "Optical visor accessory linked to hero_robot."
                    await set_entity_tags(proj_db, glasses_ent.id, ["prop", "accessory"])
                sh010_ent = await proj_db.get(Entity, sh010_id)
                if sh010_ent is not None:
                    sh010_ent.entity_type = "Shot"
                    sh010_ent.description = "Sequence opening shot featuring hero_robot."
                    await set_entity_tags(proj_db, sh010_ent.id, ["shot", "seq010"])
                await proj_db.flush()
                # Keep Task.parent_entity_type in sync after setting entity_type
                all_ent_map = {
                    e.id: e.entity_type
                    for e in (await proj_db.execute(select(Entity))).scalars().all()
                }
                for t_sync in (await proj_db.execute(select(Task))).scalars().all():
                    t_sync.parent_entity_type = all_ent_map.get(t_sync.entity_id)

                # Seed studios, departments, and demo accounts for every role (CR03 7A)
                depts_by_name = {
                    d.name: d for d in (await proj_db.execute(select(Department))).scalars().all()
                }
                roles_by_name = {
                    r.name: r for r in (await proj_db.execute(select(Role))).scalars().all()
                }
                # Studios are global: create them, link them, then copy them in.
                seeded = []
                for s_name, s_kind, s_color in (
                    ("Studio Internal", "internal", "--series-1"),
                    ("Outsource FX Co", "external", "--series-4"),
                    ("Client Studio", "client", "--series-3"),
                ):
                    g = Studio(name=s_name, kind=s_kind, color=s_color)
                    app_db.add(g)
                    await app_db.flush()
                    app_db.add(ProjectStudio(project_uuid=ctx.uuid, studio_id=g.id))
                    seeded.append(g.id)
                await app_db.flush()
                await sync_project_studios(app_db, proj_db, ctx.uuid)
                c_internal, c_external, c_client = [
                    await proj_db.get(LinkedStudio, sid) for sid in seeded
                ]
                assert c_internal and c_external and c_client

                for d_name, dept_obj in depts_by_name.items():
                    proj_db.add(
                        StudioDepartment(studio_id=c_internal.id, department_id=dept_obj.id)
                    )
                    if d_name == "FX":
                        proj_db.add(
                            StudioDepartment(studio_id=c_external.id, department_id=dept_obj.id)
                        )

                demo_pw_hash = hash_password(password)
                demo_users_spec: list[tuple[str, str, str, uuid.UUID | None, list[str]]] = [
                    ("qa_admin", "QA Administrator", "admin", c_internal.id, list(depts_by_name)),
                    ("prod_maya", "Maya Chen", "producer", c_internal.id, list(depts_by_name)),
                    ("dir_alex", "Alex Vance", "director", c_internal.id, list(depts_by_name)),
                    (
                        "sup_elena",
                        "Elena Rostova",
                        "supervisor",
                        c_internal.id,
                        ["Modeling", "Lookdev", "Lighting"],
                    ),
                    ("lead_marco", "Marco Silva", "lead", c_internal.id, ["Modeling", "Rigging"]),
                    ("art_sam", "Sam Rivera", "artist", c_internal.id, ["Modeling", "Animation"]),
                    ("ext_li", "Li Wei", "external", c_external.id, ["FX"]),
                    ("cli_jordan", "Jordan Blake", "client", c_client.id, []),
                ]
                seeded_users: dict[str, User] = {}
                for uname, fname, rname, studio_id, u_depts in demo_users_spec:
                    u = User(
                        username=uname,
                        full_name=fname,
                        email=f"{uname}@organum.local",
                        password_hash=demo_pw_hash,
                        role_id=roles_by_name[rname].id,
                        studio_id=studio_id,
                        is_active=True,
                        must_change_password=False,
                        has_initial_password=False,
                    )
                    proj_db.add(u)
                    await proj_db.flush()
                    seeded_users[uname] = u
                    for dn in u_depts:
                        if dn in depts_by_name:
                            proj_db.add(
                                UserDepartment(user_id=u.id, department_id=depts_by_name[dn].id)
                            )

                # Assign capacities and client shares on demo tasks for Gate A verification
                tasks_rows = (
                    await proj_db.execute(
                        select(Task, Department.name, Product)
                        .join(EntityDepartment, EntityDepartment.id == Task.entity_department_id)
                        .join(Department, Department.id == Task.department_id)
                        .outerjoin(Product, Product.task_id == Task.id)
                    )
                ).all()
                now = datetime.now(UTC)
                today_d = now.date()
                sh010_tasks: dict[str, Task] = {}
                hero_mod_task: Task | None = None
                hero_light_task: Task | None = None
                glasses_mod_task: Task | None = None

                for task_row, dept_name, prod_row in tasks_rows:
                    if dept_name == "Modeling" and task_row.name == "main":
                        task_row.bid_hours = 24.0
                        task_row.ideal_start_date = today_d - timedelta(days=2)
                        task_row.ideal_finish_date = today_d + timedelta(days=3)
                        if task_row.entity_id == glasses_id:
                            glasses_mod_task = task_row
                            task_row.status = "APP"
                            task_row.approved_version_id = task_row.latest_version_id
                        elif hero_ent is not None and task_row.entity_id == hero_ent.id:
                            hero_mod_task = task_row
                            task_row.status = "P_LEAD"
                            task_row.needs_sup_review = True
                            task_row.actual_start_date = today_d - timedelta(days=2)
                            task_row.logged_hours = 6.0
                            proj_db.add(
                                TimeLog(
                                    task_id=task_row.id,
                                    user_id=seeded_users["art_sam"].id,
                                    work_date=today_d - timedelta(days=1),
                                    hours=6.0,
                                    note="Base chassis bevels and clean topology pass.",
                                )
                            )
                            proj_db.add(
                                TaskReview(
                                    task_id=task_row.id,
                                    round_no=1,
                                    version_id=task_row.latest_version_id,
                                    stage="lead",
                                    decision="pending",
                                    reviewer_id=seeded_users["art_sam"].id,
                                    acted_as="capacity:artist",
                                )
                            )
                        proj_db.add(
                            TaskAssignment(
                                task_id=task_row.id,
                                user_id=seeded_users["art_sam"].id,
                                assignment_role="artist",
                            )
                        )
                        proj_db.add(
                            TaskAssignment(
                                task_id=task_row.id,
                                user_id=seeded_users["lead_marco"].id,
                                assignment_role="lead",
                            )
                        )
                        proj_db.add(
                            TaskAssignment(
                                task_id=task_row.id,
                                user_id=seeded_users["sup_elena"].id,
                                assignment_role="supervisor",
                            )
                        )
                    if dept_name == "Lighting" and task_row.name == "beauty":
                        hero_light_task = task_row
                        task_row.needs_client_review = True
                        task_row.status = "P_CLIENT"
                        task_row.priority = "high"
                        task_row.bid_hours = 16.0
                        task_row.ideal_start_date = today_d - timedelta(days=1)
                        task_row.ideal_finish_date = today_d + timedelta(days=2)
                        # Director holds explicit supervisor capacity on Lighting/beauty
                        proj_db.add(
                            TaskAssignment(
                                task_id=task_row.id,
                                user_id=seeded_users["dir_alex"].id,
                                assignment_role="supervisor",
                            )
                        )
                        # Share Lighting/beauty + v0001 with Client Studio
                        proj_db.add(
                            TaskShare(
                                task_id=task_row.id,
                                studio_id=c_client.id,
                                shared_by=seeded_users["prod_maya"].id,
                                shared_at=now,
                            )
                        )
                        if prod_row is not None and prod_row.master_version_id is not None:
                            proj_db.add(
                                VersionShare(
                                    version_id=prod_row.master_version_id,
                                    studio_id=c_client.id,
                                    shared_by=seeded_users["prod_maya"].id,
                                    shared_at=now,
                                )
                            )
                            proj_db.add(
                                TaskReview(
                                    task_id=task_row.id,
                                    round_no=1,
                                    version_id=prod_row.master_version_id,
                                    stage="client",
                                    decision="pending",
                                    reviewer_id=seeded_users["dir_alex"].id,
                                    acted_as="role:director",
                                )
                            )
                        proj_db.add(
                            TaskComment(
                                task_id=task_row.id,
                                author_id=seeded_users["sup_elena"].id,
                                kind="note",
                                visibility="internal",
                                body="Internal: key light intensity bumped +0.5 EV.",
                            )
                        )
                        proj_db.add(
                            TaskComment(
                                task_id=task_row.id,
                                author_id=seeded_users["prod_maya"].id,
                                kind="note",
                                visibility="client",
                                body="Client review ready for beauty v0001 look check.",
                            )
                        )
                    if task_row.entity_id == sh010_id:
                        sh010_tasks[dept_name] = task_row
                        task_row.bid_hours = 16.0
                        task_row.ideal_start_date = today_d + timedelta(days=1)
                        task_row.ideal_finish_date = today_d + timedelta(days=5)
                        if dept_name == "Lighting":
                            task_row.status = "WTG"
                    if dept_name == "FX" and task_row.name == "audio":
                        proj_db.add(
                            TaskAssignment(
                                task_id=task_row.id,
                                user_id=seeded_users["ext_li"].id,
                                assignment_role="artist",
                            )
                        )

                # Seed entity links (glasses -> hero_robot -> sh010) and dependency templates
                if hero_ent is not None and glasses_ent is not None and sh010_ent is not None:
                    proj_db.add_all(
                        [
                            EntityLink(
                                source_entity_id=glasses_ent.id,
                                target_entity_id=hero_ent.id,
                                link_type="accessory",
                                created_by=seeded_users["prod_maya"].id,
                            ),
                            EntityLink(
                                source_entity_id=hero_ent.id,
                                target_entity_id=sh010_ent.id,
                                link_type="cast",
                                created_by=seeded_users["prod_maya"].id,
                            ),
                        ]
                    )

                for up_d, dn_d, thresh in (
                    ("Modeling", "Rigging", "APP"),
                    ("Rigging", "Lighting", "APP"),
                    ("Lookdev", "Lighting", "PUBLISHED"),
                ):
                    if up_d in depts_by_name and dn_d in depts_by_name:
                        proj_db.add(
                            DependencyTemplate(
                                upstream_department_id=depts_by_name[up_d].id,
                                downstream_department_id=depts_by_name[dn_d].id,
                                threshold=thresh,
                                enabled=True,
                            )
                        )

                if "Lighting" in sh010_tasks and "Rigging" in sh010_tasks:
                    proj_db.add(
                        TaskDependency(
                            task_id=sh010_tasks["Lighting"].id,
                            upstream_task_id=sh010_tasks["Rigging"].id,
                            threshold="APP",
                            from_entity_link=False,
                            created_by=seeded_users["sup_elena"].id,
                        )
                    )
                if hero_light_task is not None and hero_mod_task is not None:
                    proj_db.add(
                        TaskDependency(
                            task_id=hero_light_task.id,
                            upstream_task_id=hero_mod_task.id,
                            threshold="PUBLISHED",
                            from_entity_link=False,
                            created_by=seeded_users["sup_elena"].id,
                        )
                    )
                if glasses_mod_task is not None:
                    proj_db.add(
                        TaskEvent(
                            task_id=glasses_mod_task.id,
                            user_id=seeded_users["qa_admin"].id,
                            acted_as="role:admin",
                            source="system",
                            field="status",
                            old_value="RDY",
                            new_value="APP",
                        )
                    )

                await proj_db.commit()

                all_active = (
                    (await proj_db.execute(select(User.username).where(User.is_active.is_(True))))
                    .scalars()
                    .all()
                )
                await sync_user_project_index(
                    app_db, ctx.uuid, ctx.name, [str(u) for u in all_active]
                )
                await seed_accounts(app_db, ctx.uuid, proj_db)
                await app_db.commit()
            print(
                f"E2E project built at {root} ({ctx.uuid}): "
                f"entities={rep.entities_scanned} versions={rep.versions_registered} "
                f"files={rep.files_scanned} mp4={mp4_ok}"
            )
    finally:
        await proj_registry.dispose_all()
        await app_engine.dispose()


async def reset_passwords(settings: Settings, password: str) -> None:
    """An existing fixture: every account gets this run's password, and no lockout."""
    engine, sessions = create_engine_and_sessionmaker(settings.app_db_url)
    try:
        async with sessions() as db:
            pw_hash = hash_password(password)
            for account in (await db.execute(select(Account))).scalars():
                account.password_hash = pw_hash
                account.must_change_password = False
                account.has_initial_password = False
            await db.commit()
    finally:
        await engine.dispose()


async def seed_costs(settings: Settings) -> str:
    engine, sessions = create_engine_and_sessionmaker(settings.app_db_url)
    try:
        async with sessions() as db:
            return await e2e_costs.seed(db)
    finally:
        await engine.dispose()


def write_credentials(settings: Settings, password: str) -> Path:
    path = data_dir(settings) / CREDENTIALS_FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        json.dump({"admin": "qa_admin", "password": password}, fh)
    return path


async def prepare(settings: Settings, password: str) -> None:
    marker = data_dir(settings) / COMPLETE_MARKER
    if marker.is_file():
        await asyncio.to_thread(upgrade_app_db, settings.app_db_url)
        await reset_passwords(settings, password)
    else:
        await build_project(settings, password)
    print(await seed_costs(settings))
    marker.write_text("complete\n", encoding="utf-8")


def main() -> None:
    settings = get_settings()
    check_isolated(settings)
    password = os.environ.get("ORGANUM_E2E_PASSWORD") or secrets.token_urlsafe(18)
    validate_password(password, "qa_admin")
    asyncio.run(prepare(settings, password))
    print(f"Credentials written to {write_credentials(settings, password)}")


if __name__ == "__main__":
    main()
