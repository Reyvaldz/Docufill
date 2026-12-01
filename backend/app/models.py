from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import relationship

from .database import Base


class Category(Base):
    __tablename__ = 'categories'

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False, unique=True)
    description = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    templates = relationship('Template', back_populates='category')


class Template(Base):
    __tablename__ = 'templates'

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(200), nullable=False)
    category_id = Column(Integer, ForeignKey('categories.id'), nullable=False)
    description = Column(Text, nullable=True)
    status = Column(String(20), default='active')
    version = Column(String(20), default='1.0')
    file_name = Column(String(255), nullable=True)
    custom_fields = Column(Text, nullable=False, default='[]')
    field_options = Column(Text, nullable=False, default='{}')
    hidden_fields = Column(Text, nullable=False, default='[]')
    analysis_json = Column(Text, nullable=False, default='{}')
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    category = relationship('Category', back_populates='templates')
    documents = relationship('DocumentRecord', back_populates='template')


class DocumentRecord(Base):
    __tablename__ = 'documents'

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(200), nullable=False)
    category = Column(String(100), nullable=True)
    template_name = Column(String(200), nullable=True)
    template_version = Column(String(20), nullable=True)
    created_by = Column(String(100), default='user@company')
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    status = Column(String(20), default='generated')
    file_path = Column(String(255), nullable=True)
    folder_name = Column(String(120), nullable=True)
    template_id = Column(Integer, ForeignKey('templates.id'), nullable=True)
    form_config = Column(Text, nullable=False, default='{}')

    template = relationship('Template', back_populates='documents')


class EmailRecipient(Base):
    __tablename__ = 'email_recipients'

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(320), nullable=False, unique=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class EmailTemplate(Base):
    __tablename__ = 'email_templates'

    id = Column(Integer, primary_key=True, index=True)
    document_template_id = Column(Integer, ForeignKey('templates.id'), nullable=True)
    name = Column(String(120), nullable=False)
    recipients = Column(Text, nullable=False, default='[]')
    subject = Column(String(255), nullable=False)
    body = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    document_template = relationship('Template')
