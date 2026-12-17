"""add weather_region to models_3d

Revision ID: 0ddb72bbe93b
Revises: f9e0f8823af1
Create Date: 2026-08-30 18:24:52.582057

手写迁移（autogenerate 在本环境不可用：随附开发库为精简 SQLite，仅含 models_3d 表，
autogenerate 会把 metadata 中其余表误判为"待删除"，导致 drop_table 灾难性产物）。
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0ddb72bbe93b'
down_revision: Union[str, None] = 'f9e0f8823af1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("models_3d", sa.Column("weather_region", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("models_3d", "weather_region")
