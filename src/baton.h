#ifndef __BATON_H__
#define __BATON_H__

#include <atomic>
#include <memory>
#include <v8.h>

typedef std::shared_ptr<v8::Global<v8::Function>> PersistentCallback;

extern std::atomic<int> nextBatonID;

template<class T>
class Baton {
public:
  Baton(T *object, PersistentCallback callback)
    : id(nextBatonID.fetch_add(1, std::memory_order_relaxed) + 1),
      instance(object),
      callback(callback)
  {}

  virtual ~Baton() {
    if (callback) {
      callback->Reset();
    }
  }

  int id;

  T *instance;

  PersistentCallback callback;
};

#endif
