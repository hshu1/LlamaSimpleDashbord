$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$code = @"
using System;
using System.Runtime.InteropServices;
using System.IO;

namespace ModernDialog {
    public class FolderPicker {
        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
        public static extern void SHCreateItemFromParsingName(
            [In, MarshalAs(UnmanagedType.LPWStr)] string pszPath,
            [In] IntPtr pbc,
            [In, MarshalAs(UnmanagedType.LPStruct)] Guid riid,
            [Out, MarshalAs(UnmanagedType.Interface)] out IShellItem ppv);

        [ComImport]
        [Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        public interface IShellItem {
            void BindToHandler([In] IntPtr pbc, [In, MarshalAs(UnmanagedType.LPStruct)] Guid bhid, [In, MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IntPtr ppv);
            void GetParent([MarshalAs(UnmanagedType.Interface)] out IShellItem ppsi);
            void GetDisplayName([In] uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
            void GetAttributes([In] uint sfgaoMask, out uint psfgaoAttribs);
            void Compare([In, MarshalAs(UnmanagedType.Interface)] IShellItem psi, [In] uint hint, out int piOrder);
        }

        [ComImport]
        [Guid("42f85136-db7e-439c-85f1-e4075d135fc8")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        public interface IFileOpenDialog {
            [PreserveSig] int Show([In] IntPtr parent);
            void SetFileTypes([In] uint cFileTypes, [In] IntPtr rgFilterSpec);
            void SetFileTypeIndex([In] uint iFileType);
            void GetFileTypeIndex(out uint piFileType);
            void Advise([In, MarshalAs(UnmanagedType.Interface)] IntPtr pfde, out uint pdwCookie);
            void Unadvise([In] uint dwCookie);
            void SetOptions([In] uint fos);
            void GetOptions(out uint pfos);
            void SetDefaultFolder([In, MarshalAs(UnmanagedType.Interface)] IShellItem psi);
            void SetFolder([In, MarshalAs(UnmanagedType.Interface)] IShellItem psi);
            void GetFolder([MarshalAs(UnmanagedType.Interface)] out IShellItem ppsi);
            void GetCurrentSelection([MarshalAs(UnmanagedType.Interface)] out IShellItem ppsi);
            void SetFileName([In, MarshalAs(UnmanagedType.LPWStr)] string pszName);
            void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
            void SetTitle([In, MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
            void SetOkButtonLabel([In, MarshalAs(UnmanagedType.LPWStr)] string pszText);
            void SetFileNameLabel([In, MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
            void GetResult([MarshalAs(UnmanagedType.Interface)] out IShellItem ppsi);
            void AddPlace([In, MarshalAs(UnmanagedType.Interface)] IShellItem psi, int fdap);
            void SetDefaultExtension([In, MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
            void Close([MarshalAs(UnmanagedType.Error)] int hr);
            void SetClientGuid([In, MarshalAs(UnmanagedType.LPStruct)] Guid guid);
            void ClearClientData();
            void SetFilter([MarshalAs(UnmanagedType.Interface)] IntPtr pFilter);
            void GetResults([MarshalAs(UnmanagedType.Interface)] out IntPtr ppenum);
            void GetSelectedItems([MarshalAs(UnmanagedType.Interface)] out IntPtr ppsai);
        }

        [ComImport]
        [Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
        [ClassInterface(ClassInterfaceType.None)]
        public class FileOpenDialogRCW {}

        public static string ShowDialog(string title, string initialDir, IntPtr owner) {
            var dialog = (IFileOpenDialog)new FileOpenDialogRCW();
            try {
                uint options;
                dialog.GetOptions(out options);
                // FOS_PICKFOLDERS = 0x20, FOS_FORCEFILESYSTEM = 0x40, FOS_PATHMUSTEXIST = 0x800
                dialog.SetOptions(options | 0x00000020 | 0x00000040 | 0x00000800);
                
                if (!string.IsNullOrEmpty(title)) {
                    dialog.SetTitle(title);
                }

                string targetDir = initialDir;
                if (string.IsNullOrEmpty(targetDir) || !Directory.Exists(targetDir)) {
                    targetDir = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                }

                if (!string.IsNullOrEmpty(targetDir) && Directory.Exists(targetDir)) {
                    Guid riid = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
                    IShellItem folderItem;
                    SHCreateItemFromParsingName(targetDir, IntPtr.Zero, riid, out folderItem);
                    if (folderItem != null) {
                        dialog.SetFolder(folderItem);
                        dialog.SetDefaultFolder(folderItem);
                    }
                }

                int hr = dialog.Show(owner);
                if (hr == 0) {
                    IShellItem item;
                    dialog.GetResult(out item);
                    if (item != null) {
                        string path;
                        item.GetDisplayName(0x80058000, out path); // SIGDN_FILESYSPATH
                        return path;
                    }
                }
                return null;
            } finally {
                try {
                    Marshal.ReleaseComObject(dialog);
                } catch {}
            }
        }
    }
}
"@
try { Add-Type -TypeDefinition $code } catch { $code = $null }

function Show-PathPicker($request) {
    $initial = ([string]$request.initialPath).Trim().Trim('"').Trim("'")
    $directory = [Environment]::GetFolderPath('MyDocuments')
    $filename = ''
    if ([IO.Directory]::Exists($initial)) {
        $directory = $initial
    } elseif ([IO.File]::Exists($initial)) {
        $directory = [IO.Path]::GetDirectoryName($initial)
        $filename = [IO.Path]::GetFileName($initial)
    }
    $owner = [Windows.Forms.Form]::new()
    $owner.TopMost = $true
    $dialog = $null
    try {
        if ($request.mode -eq 'file') {
            $dialog = [Windows.Forms.OpenFileDialog]::new()
            $dialog.Title = $request.title
            $dialog.Filter = $request.filter
            $dialog.InitialDirectory = $directory
            $dialog.FileName = $filename
            $dialog.RestoreDirectory = $true
            if ($dialog.ShowDialog($owner) -eq 'OK') { return $dialog.FileName }
        } elseif ($code) {
            return [ModernDialog.FolderPicker]::ShowDialog($request.title, $directory, $owner.Handle)
        } else {
            $dialog = [Windows.Forms.FolderBrowserDialog]::new()
            $dialog.Description = $request.title
            $dialog.SelectedPath = $directory
            if ($dialog.ShowDialog($owner) -eq 'OK') { return $dialog.SelectedPath }
        }
    } finally {
        if ($dialog) { $dialog.Dispose() }
        $owner.Dispose()
    }
}

while ($null -ne ($line = [Console]::ReadLine())) {
    try {
        $request = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line)) | ConvertFrom-Json
        if ($request.mode -eq 'warm') {
            $reply = @{ success = $true; modern = [bool]$code }
        } else {
            $selected = Show-PathPicker $request
            if ($selected) { $reply = @{ success = $true; path = $selected } }
            else { $reply = @{ success = $false; cancelled = $true } }
        }
    } catch {
        $reply = @{ success = $false; error = $_.Exception.Message }
    }
    [Console]::WriteLine(($reply | ConvertTo-Json -Compress))
}
