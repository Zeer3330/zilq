// mobile/app/src/main/cpp/node_jni.cpp
// libnode 的 JNI 入口：Java 侧在后台线程调 start()，这里把脚本路径与工作目录交给 node::Start。
// node::Start 会一直跑到脚本退出，所以只能在非 UI 线程调用（NodeRuntime.kt 里用 Thread 起）。
#include <jni.h>
#include <fcntl.h>
#include <unistd.h>
#include <cstdio>
#include <string>
#include <vector>

namespace node {
int Start(int argc, char* argv[]);
}

extern "C" JNIEXPORT jint JNICALL
Java_top_izuna_zilq_NodeRuntime_nativeStart(JNIEnv* env, jobject /*thiz*/, jstring script, jstring workDir, jstring logPath) {
    const char* scriptChars = env->GetStringUTFChars(script, nullptr);
    const char* cwdChars = env->GetStringUTFChars(workDir, nullptr);
    const char* logChars = env->GetStringUTFChars(logPath, nullptr);

    std::string scriptPath(scriptChars ? scriptChars : "");
    std::string directory(cwdChars ? cwdChars : "");
    std::string logFile(logChars ? logChars : "");
    env->ReleaseStringUTFChars(script, scriptChars);
    env->ReleaseStringUTFChars(workDir, cwdChars);
    env->ReleaseStringUTFChars(logPath, logChars);

    // node 从 argv[0] 取进程名，从文件名判断是不是 .mjs（ESM）。
    std::vector<std::string> owned;
    owned.push_back("node");
    owned.push_back(scriptPath);

    std::vector<char*> argv;
    argv.reserve(owned.size() + 1);
    for (std::string& item : owned) {
        // NDK r21 的 libc++ 在 C++14 下 string::data() 是 const char*，这里直接转。
        argv.push_back(const_cast<char*>(item.c_str()));
    }
    argv.push_back(nullptr);

    if (!directory.empty()) {
        chdir(directory.c_str());
    }

    // node 的 stdout/stderr 在 Android 上默认没有去处：重定向到文件，脚本报错才看得见。
    if (!logFile.empty()) {
        int fd = open(logFile.c_str(), O_WRONLY | O_CREAT | O_APPEND, 0600);
        if (fd >= 0) {
            dup2(fd, STDOUT_FILENO);
            dup2(fd, STDERR_FILENO);
            close(fd);
        }
    }
    return node::Start(static_cast<int>(argv.size()) - 1, argv.data());
}
