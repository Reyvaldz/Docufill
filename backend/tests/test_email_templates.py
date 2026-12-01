import unittest

from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.main import _email_template_out, _email_template_values
from app.models import Category, EmailRecipient, EmailTemplate, Template


class EmailTemplateMappingTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine('sqlite://')
        Base.metadata.create_all(bind=self.engine)
        self.session = sessionmaker(bind=self.engine)()

        self.category = Category(name='Finance')
        self.session.add(self.category)
        self.session.flush()
        self.document_template = Template(
            name='Reimbursement',
            category_id=self.category.id,
            file_name='reimbursement.xlsx',
        )
        self.non_spreadsheet_template = Template(
            name='Letter',
            category_id=self.category.id,
            file_name='letter.docx',
        )
        self.session.add_all(
            [
                self.document_template,
                self.non_spreadsheet_template,
                EmailRecipient(email='finance@example.com'),
            ]
        )
        self.session.commit()

    def tearDown(self):
        self.session.close()
        Base.metadata.drop_all(bind=self.engine)
        self.engine.dispose()

    def payload(self, document_template_id):
        return {
            'document_template_id': document_template_id,
            'name': 'Finance reimbursement',
            'recipients': ['finance@example.com'],
            'subject': 'Pengajuan {document_name}',
            'body': 'Mohon diproses.',
        }

    def test_email_template_maps_to_document_template_and_division(self):
        values = _email_template_values(
            self.payload(str(self.document_template.id)),
            self.session,
        )
        email_template = EmailTemplate(**values)
        self.session.add(email_template)
        self.session.commit()

        result = _email_template_out(email_template)

        self.assertEqual(self.document_template.id, result['document_template_id'])
        self.assertEqual('Reimbursement', result['document_template_name'])
        self.assertEqual('Finance', result['document_category_name'])

    def test_rejects_duplicate_email_template_for_document_template(self):
        self.session.add(
            EmailTemplate(
                **_email_template_values(
                    self.payload(self.document_template.id),
                    self.session,
                )
            )
        )
        self.session.commit()

        with self.assertRaises(HTTPException) as error:
            _email_template_values(
                self.payload(self.document_template.id),
                self.session,
            )

        self.assertEqual(409, error.exception.status_code)

    def test_rejects_non_spreadsheet_document_template(self):
        with self.assertRaises(HTTPException) as error:
            _email_template_values(
                self.payload(self.non_spreadsheet_template.id),
                self.session,
            )

        self.assertEqual(422, error.exception.status_code)
