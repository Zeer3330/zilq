// 用系统 ShellLink COM 接口生成 Windows 快捷方式（.lnk）。
// 这是 Windows 自己的标准实现，生成的快捷方式目标/图标都能被正确解析。
using System.Runtime.InteropServices;
using System.Text;

[ComImport]
[Guid("000214F9-0000-0000-C000-000000000046")]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellLinkW
{
    void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cchMaxPath, out IntPtr pfd, uint fFlags);
    void GetIDList(out IntPtr ppidl);
    void SetIDList(IntPtr pidl);
    void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cchMaxName);
    void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cchMaxPath);
    void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
    void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cchMaxPath);
    void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
    void GetHotkey(out short pwHotkey);
    void SetHotkey(short wHotkey);
    void GetShowCmd(out int piShowCmd);
    void SetShowCmd(int iShowCmd);
    void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cchIconPath, out int piIcon);
    void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
    void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, uint dwReserved);
    void Resolve(IntPtr hwnd, uint fFlags);
    void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
}

[ComImport]
[Guid("0000010B-0000-0000-C000-000000000046")]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPersistFile
{
    void GetClassID(out Guid pClassID);
    [PreserveSig] int IsDirty();
    void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
    void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
    void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
    void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
}

static class Program
{
    static int Main()
    {
        const string exe = @"F:\Program\Folia\launcher\Folia.exe";
        const string workDir = @"F:\Program\Folia";
        const string desktopLink = @"C:\Users\zheng\Desktop\Folia.lnk";

        if (!File.Exists(exe))
        {
            Console.Error.WriteLine($"找不到可执行文件：{exe}");
            return 1;
        }

        var clsid = new Guid("00021401-0000-0000-C000-000000000046");
        var type = Type.GetTypeFromCLSID(clsid);
        if (type is null) { Console.Error.WriteLine("无法获取 ShellLink CLSID"); return 1; }

        object com = Activator.CreateInstance(type)!;
        var link = (IShellLinkW)com;
        link.SetPath(exe);
        link.SetWorkingDirectory(workDir);
        link.SetDescription("Folia - 调试模式启动器");
        link.SetIconLocation(exe, 0);

        var persist = (IPersistFile)com;
        persist.Save(desktopLink, true);

        Console.WriteLine($"已生成：{desktopLink}");
        Console.WriteLine($"目标：{exe}");
        return 0;
    }
}
