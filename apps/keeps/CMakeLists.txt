cmake_minimum_required(VERSION 3.15)
project(KeepsCameraWorker LANGUAGES C)
include(CTest)

# Only the Mac helper uses C. Keep its pinned Wi-Fi backend offline-buildable.
set(pict CameraWorker/vendor/libpict/src)
set(fuji CameraWorker/vendor/libfuji/lib)
add_library(camera_ptp STATIC
    ${pict}/operations.c ${pict}/packet.c ${pict}/enums.c ${pict}/data.c
    ${pict}/enum_dump.c ${pict}/lib.c ${pict}/conv.c ${pict}/generic.c
    ${pict}/transport.c ${pict}/ip.c ${pict}/no_usb.c CameraWorker/no_usb_support.c)
target_include_directories(camera_ptp PUBLIC ${pict})
target_compile_definitions(camera_ptp PRIVATE VERBOSE)
add_library(camera_fuji STATIC
    ${fuji}/fuji.c ${fuji}/data.c ${fuji}/plat.c ${fuji}/exif.c)
target_include_directories(camera_fuji PUBLIC ${fuji} CameraWorker)
target_link_libraries(camera_fuji PUBLIC camera_ptp)
add_executable(libfuji-cli CameraWorker/cli.c CameraWorker/gallery_session.c
    CameraWorker/gallery_handles.c)
target_link_libraries(libfuji-cli PRIVATE camera_fuji)
if(BUILD_TESTING)
    add_executable(fuji-gallery-fake tests/gallery_session_fake.c CameraWorker/gallery_session.c)
    target_link_libraries(fuji-gallery-fake PRIVATE camera_fuji)
    add_executable(fuji-handles-test tests/gallery_handles_test.c CameraWorker/gallery_handles.c)
    target_link_libraries(fuji-handles-test PRIVATE camera_fuji)
    add_test(NAME gallery-handles COMMAND fuji-handles-test)
endif()
