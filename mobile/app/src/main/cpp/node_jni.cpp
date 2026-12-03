// mobile/app/src/main/cpp/node_jni.cpp
// libnode 的 JNI 入口：Java 侧在后台线程调 start()，这里把脚本路径与工作目录交给 node::Start。
// node::Start 会一直跑到脚本退出，所以只能在非 UI 线程调用（NodeRuntime.kt 里用 Thread 起）。
#include <jni.h>
#include <unistd.h>
#include <string>
#include <vector>

namespace node {
int Start(int argc, char* argv[]);
}

extern "C" JNIEXPORT jint JNICALL
Java_top_izuna_zilq_NodeRuntime_nativeStart(JNIEnv* env, jobject /*thiz*/, jstring script, jstring workDir) {
    const char* scriptChars = env->GetStringUTFChars(script, nullptr);
    const char* cwdChars = env->GetStringUTFChars(workDir, nullptr);

    std::string scriptPath(scriptChars ? scriptChars : "");
    std::string directory(cwdChars ? cwdChars : "");
    env->ReleaseStringUTFChars(script, scriptChars);
    env->ReleaseStringUTFChars(workDir, cwdChars);

    // node 从 argv[0] 取进程名，从文件名判断是不是 .mjs（ESM）。
    std::vector<std::string> owned;
    owned.push_back("node");
    owned.push_back(scriptPath);

    std::vector<char*> argv;
    argv.reserve(owned.size() + 1);
    for (std::string& item : owned) {
        argv.push_back(item.data());
    }
    argv.push_back(nullptr);

    if (!directory.empty()) {
        chdir(directory.c_str());
    }
    return node::Start(static_cast<int>(argv.size()) - 1, argv.data());
}
