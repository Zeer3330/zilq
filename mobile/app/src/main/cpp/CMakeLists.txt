# mobile/app/src/main/cpp/CMakeLists.txt
# 只编一个薄 JNI 层；node 本身是 nodejs-mobile 预编的 libnode.so（在 jniLibs/<abi>/ 里）。
cmake_minimum_required(VERSION 3.22)
project(zilqnode CXX)

add_library(zilqnode SHARED node_jni.cpp)

# libnode.so 从 jniLibs 拷到 CMake 能看见的位置（Gradle 里做了这一步）
set(NODE_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../jniLibs/${ANDROID_ABI})

target_include_directories(zilqnode PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/include/node)

add_library(libnode SHARED IMPORTED)
set_target_properties(libnode PROPERTIES IMPORTED_LOCATION ${NODE_DIR}/libnode.so)

find_library(log-lib log)
target_link_libraries(zilqnode libnode ${log-lib})
