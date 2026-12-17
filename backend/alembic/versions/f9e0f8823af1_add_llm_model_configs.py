"""add_llm_model_configs

Revision ID: f9e0f8823af1
Revises: b8cb445fa620
Create Date: 2026-08-19 10:42:54.103230
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f9e0f8823af1'
down_revision: Union[str, None] = 'b8cb445fa620'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
