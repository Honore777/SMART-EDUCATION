"""
Class-level visibility rules.

A teacher who takes P1 and P2 has no business reading P5 records, and a head of
class owns exactly one class. Office, finance, and welfare roles work
school-wide because their job requires it.

Every router that lists student data funnels through `visible_classroom_ids` so
the rule lives in one place and cannot drift between modules.
"""
from sqlalchemy import or_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.auth import TokenPayload
from app.models import Classroom, ClassSubject, UserRole


# Roles whose work spans the whole school, so no class filter applies.
SCHOOL_WIDE_ROLES = {
    UserRole.OWNER.value,
    UserRole.ADMIN.value,
    UserRole.HEAD_OF_STUDIES.value,
    UserRole.FINANCE.value,
    UserRole.DISCIPLINE.value,
    UserRole.DISCIPLINE_MANAGER.value,
    UserRole.LIBRARIAN.value,
    UserRole.STORE.value,
}

# Roles limited to the classes they teach or head.
CLASS_SCOPED_ROLES = {
    UserRole.TEACHER.value,
    UserRole.HEAD_OF_CLASS.value,
}

# Everyone who works at the school — i.e. every role except `parent`.
# Parents live entirely inside the /parents/* portal and must never browse the
# raw school registers (student lists, mark sheets, whole-class attendance).
STAFF_ROLES = tuple(sorted(SCHOOL_WIDE_ROLES | CLASS_SCOPED_ROLES))


def is_class_scoped(token: TokenPayload) -> bool:
    """True when this user may only see their own classes."""
    return token.role in CLASS_SCOPED_ROLES


async def visible_classroom_ids(
    db: AsyncSession, token: TokenPayload
) -> set[int] | None:
    """
    Classroom ids this user may read.

    `None` means unrestricted (school-wide role). An empty set means the user
    is class-scoped but has no class yet — they should see nothing rather than
    everything, which is the safe default.
    """
    if not is_class_scoped(token):
        return None

    user_id = int(token.sub)
    rows = await db.execute(
        select(Classroom.id)
        .outerjoin(ClassSubject, ClassSubject.classroom_id == Classroom.id)
        .where(
            Classroom.tenant_id == token.tenant_id,
            or_(
                Classroom.head_of_class_id == user_id,
                ClassSubject.teacher_id == user_id,
            ),
        )
    )
    return {row[0] for row in rows.all()}


async def assert_can_read_classroom(
    db: AsyncSession, token: TokenPayload, classroom_id: int
) -> None:
    """Raise 403 when a class-scoped user asks for a class they don't work with."""
    from fastapi import HTTPException

    allowed = await visible_classroom_ids(db, token)
    if allowed is None:
        return
    if classroom_id not in allowed:
        raise HTTPException(
            status_code=403,
            detail="You can only view classes you teach or head.",
        )


async def teaches_subject_in_class(
    db: AsyncSession, token: TokenPayload, classroom_id: int, subject_id: int
) -> bool:
    """Whether this user is the assigned teacher for that subject in that class."""
    row = await db.execute(
        select(ClassSubject.id).where(
            ClassSubject.tenant_id == token.tenant_id,
            ClassSubject.teacher_id == int(token.sub),
            ClassSubject.classroom_id == classroom_id,
            ClassSubject.subject_id == subject_id,
        )
    )
    return row.scalar_one_or_none() is not None


async def assert_can_enter_marks(
    db: AsyncSession, token: TokenPayload, classroom_id: int, subject_id: int
) -> None:
    """
    A teacher may only enter marks for a subject they are assigned to teach in
    that class. A head of class may enter marks for any subject in the class
    they head; the office may enter anything.
    """
    from fastapi import HTTPException

    if token.role == UserRole.TEACHER.value:
        if not await teaches_subject_in_class(db, token, classroom_id, subject_id):
            raise HTTPException(
                status_code=403,
                detail="You are not assigned to teach this subject in this class.",
            )
    elif token.role == UserRole.HEAD_OF_CLASS.value:
        room = await db.get(Classroom, classroom_id)
        head_here = room is not None and room.head_of_class_id == int(token.sub)
        if not head_here and not await teaches_subject_in_class(
            db, token, classroom_id, subject_id
        ):
            raise HTTPException(
                status_code=403,
                detail="You can only enter marks for the class you head or a "
                       "subject you are assigned to teach.",
            )
