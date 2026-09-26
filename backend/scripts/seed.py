"""
Standalone seed script for local development.

Creates a demo school, its owner, and sample data so you can log in immediately.
Run from the `backend` folder:

    python scripts/seed.py

Required env: DATABASE_URL or SYNC_DATABASE_URL (see .env.example).
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from app.config import settings
from app.models import Base, School, User, Classroom, Subject, UserRole
from app.auth import get_password_hash


def get_sync_url():
    return settings.active_sync_database_url


def main():
    url = get_sync_url()
    engine = create_engine(url)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    # Create tables
    Base.metadata.create_all(bind=engine)

    session = SessionLocal()
    try:
        # Create demo school if it does not exist
        school = session.query(School).filter(School.slug == "demo-school").first()
        if not school:
            school = School(name="Demo Primary School", slug="demo-school", active=True)
            session.add(school)
            session.flush()
            school.tenant_id = school.id

        # Create school owner if not exists
        admin = session.query(User).filter(
            User.email == "admin@smarteducation.com",
            User.tenant_id == school.id,
        ).first()
        if not admin:
            admin = User(
                tenant_id=school.id,
                email="admin@smarteducation.com",
                full_name="Super Administrator",
                hashed_password=get_password_hash("admin123"),
                role=UserRole.OWNER,
                is_active=True,
            )
            session.add(admin)

        # Create sample class if not exists
        classroom = session.query(Classroom).filter(
            Classroom.tenant_id == school.id,
            Classroom.name == "P5 A",
        ).first()
        if not classroom:
            classroom = Classroom(
                tenant_id=school.id,
                name="P5 A",
                level="Primary 5",
                academic_year="2025-2026",
            )
            session.add(classroom)

        # Create sample subjects if not exist
        for name in ["Mathematics", "English", "Kinyarwanda", "Science", "Social Studies"]:
            exists = session.query(Subject).filter(
                Subject.tenant_id == school.id,
                Subject.name == name,
            ).first()
            if not exists:
                session.add(Subject(tenant_id=school.id, name=name))

        session.commit()
        print(f"Seeded school id={school.id}. Login: admin@smarteducation.com / admin123")
    finally:
        session.close()


if __name__ == "__main__":
    main()
