"""Offline release tests. No certificate, private key or network access needed."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import release


class SigningTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        env = patch.dict(os.environ, {
            'ProgramFiles(x86)': str(self.root),
            'LLAMA_SIGN_THUMBPRINT': 'ab ' * 20,
            'LLAMA_TIMESTAMP_URL': 'https://tsa.example.test',
            'LLAMA_SIGN_STORE': 'CurrentUser',
        })
        env.start()
        self.addCleanup(env.stop)
        for version in ('10.0.9.0', '10.0.10.0'):
            self.tool = self.root / 'Windows Kits/10/bin' / version / 'x64/signtool.exe'
            self.tool.parent.mkdir(parents=True)
            self.tool.touch()
        self.base = self.root / release.APP
        self.base.mkdir()
        self.exe = self.base / (release.APP + '.exe')
        self.exe.write_bytes(b'fixture')
        self.out = self.root / 'out'
        self.out.mkdir()
        self.zip = self.out / (release.APP + '-v1.0.0-Lite-Signed-win-x64.zip')

    def test_missing_or_invalid_config_fails_closed(self):
        for key, bad in [('LLAMA_SIGN_THUMBPRINT', ''), ('LLAMA_SIGN_THUMBPRINT', 'z' * 40),
                         ('LLAMA_TIMESTAMP_URL', ''), ('LLAMA_TIMESTAMP_URL', 'https://user:secret@host'),
                         ('LLAMA_SIGN_STORE', 'Root')]:
            with self.subTest(key=key), patch.dict(os.environ, {key: bad}):
                with self.assertRaises(ValueError):
                    release.signing_config()

    def test_missing_sdk(self):
        with patch.dict(os.environ, {'ProgramFiles(x86)': str(self.out)}):
            with self.assertRaises(FileNotFoundError):
                release.signing_config()

    @patch('release.subprocess.run')
    def test_explicit_certificate_and_timestamp(self, run):
        for store in ('CurrentUser', 'LocalMachine'):
            os.environ['LLAMA_SIGN_STORE'] = store
            release.sign_launcher(self.exe, release.signing_config())
            args = run.call_args.args[0]
            self.assertEqual(args[:2], [self.tool, 'sign'])
            self.assertEqual('/sm' in args, store == 'LocalMachine')
            self.assertEqual(args[args.index('/sha1') + 1], 'AB' * 20)
            self.assertEqual(args[args.index('/tr') + 1], 'https://tsa.example.test')
            for flag in ('/fd', '/td'):
                self.assertEqual(args[args.index(flag) + 1], 'SHA256')
            self.assertTrue(run.call_args.kwargs['check'])

    @patch('release.subprocess.run')
    def test_sign_failure_propagates(self, run):
        run.side_effect = subprocess.CalledProcessError(1, 'sign')
        with self.assertRaises(subprocess.CalledProcessError):
            release.sign_launcher(self.exe, release.signing_config())

    @patch('release.subprocess.run')
    def test_verification_warning_preserves_previous_zip(self, run):
        self.zip.write_bytes(b'previous')
        run.side_effect = subprocess.CalledProcessError(2, 'verify')
        with patch.object(release, 'OUT', self.out):
            with self.assertRaises(subprocess.CalledProcessError):
                release.archive(self.base, 'Lite-Signed', '1.0.0', release.signing_config())
        run.assert_called_once()
        args = run.call_args.args[0]
        self.assertEqual(args[1:5], ['verify', '/pa', '/all', '/tw'])
        self.assertNotEqual(args[-1], self.exe)
        self.assertEqual(self.zip.read_bytes(), b'previous')

    @patch('release.subprocess.run')
    def test_archive_verifies_extracted_launcher_before_smoke(self, run):
        with patch.object(release, 'OUT', self.out):
            release.archive(self.base, 'Lite-Signed', '1.0.0', release.signing_config())
        self.assertEqual([call.args[0][1] for call in run.call_args_list], ['verify', 'packaging/smoke.mjs'])
        with ZipFile(self.zip) as package:
            self.assertEqual(package.read(release.APP + '/' + self.exe.name), b'fixture')
