import { useEffect, useState } from 'react';

import { api } from '~/utils/api';

type createThreadModalProps = {
  showCreateThreadModal: boolean;
  setShowCreateThreadModal: (showCreateThreadModal: boolean) => void;
  parentCategory: number;
};

const CreateThreadModal = ({
  showCreateThreadModal,
  setShowCreateThreadModal,
  parentCategory,
}: createThreadModalProps) => {
  const [threadName, setThreadName] = useState('');
  const [firstPostContent, setFirstPostContent] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const apiContext = api.useContext();
  const mutation = api.thread.createThread.useMutation({
    onSuccess: () => {
      console.log('Thread created successfully!');
      apiContext.thread.invalidate().catch((err) => console.log(err));
      setThreadName('');
      setFirstPostContent('');
      setErrorMessage(null);
      setShowCreateThreadModal(false);
    },
    onError: (error: { message?: string }) => {
      console.error('Failed to create thread:', error);
      setErrorMessage(
        error.message ?? 'Thread creation failed. Please try again.'
      );
    },
  });

  const handleCreateThread = (
    threadName: string,
    parentCategory: number,
    firstPostContent: string
  ) => {
    console.log(threadName, parentCategory);
    setErrorMessage(null);
    mutation.mutate({
      name: threadName,
      categoryId: parentCategory,
      firstPostContent: firstPostContent,
    });
  };

  const handleThreadNameChange = (newName: string) => {
    setThreadName(newName);
  };

  const handleFirstPostContentChange = (newContent: string) => {
    setFirstPostContent(newContent);
  };

  // Handle Escape key globally to close modal
  useEffect(() => {
    if (!showCreateThreadModal) return;

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowCreateThreadModal(false);
      }
    };

    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('keydown', handleEscape);
    };
  }, [showCreateThreadModal, setShowCreateThreadModal]);

  return (
    <>
      {showCreateThreadModal ? (
        <>
          <div className="fixed inset-0 z-10 overflow-y-auto">
            <div
              className="fixed inset-0 h-full w-full bg-black opacity-40"
              onClick={() => setShowCreateThreadModal(false)}
              onKeyDown={(e) => {
                // Handle Escape key to close modal (standard behavior)
                // Enter and Space are intentionally not handled here to allow normal typing in inputs
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setShowCreateThreadModal(false);
                }
              }}
              role="button"
              tabIndex={0}
              aria-label="Close modal"
            ></div>
            <div
              className="flex min-h-screen items-center px-4 py-8"
              onClick={(e) => e.stopPropagation()}
              role="presentation"
            >
              <div
                className="relative mx-auto w-full max-w-lg rounded-md bg-white p-4 shadow-lg"
                role="dialog"
                aria-modal="true"
                aria-labelledby="modal-title"
              >
                <div className="mt-3 sm:flex">
                  <div className="mx-auto flex h-12 w-12 flex-none items-center justify-center rounded-full bg-red-100">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      className="h-6 w-6 text-red-600"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                    >
                      <path
                        fillRule="evenodd"
                        d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z"
                        clipRule="evenodd"
                      />
                    </svg>
                  </div>
                  <div className="mt-2 text-center sm:ml-4 sm:text-left">
                    <h4
                      id="modal-title"
                      className="text-lg font-medium text-gray-800"
                    >
                      Luo uusi lanka
                    </h4>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                      }}
                    >
                      <div className="mt-4">
                        <label
                          htmlFor="name"
                          className="block text-sm font-medium text-gray-700"
                        >
                          Nimi
                        </label>
                        <div className="mt-1">
                          <input
                            type="text"
                            name="name"
                            id="name"
                            className="block w-full rounded-md border border-gray-300 px-3 py-2 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 focus:outline-none sm:text-sm"
                            value={threadName}
                            onChange={(e) =>
                              handleThreadNameChange(e.target.value)
                            }
                            onKeyDown={(e) => {
                              // Prevent Enter from submitting the form
                              if (e.key === 'Enter') {
                                e.preventDefault();
                              }
                            }}
                          />
                        </div>
                        <div className="mt-4">
                          <label
                            htmlFor="name"
                            className="block text-sm font-medium text-gray-700"
                          >
                            Sisältö
                          </label>
                          <div className="mt-1">
                            <input
                              type="text"
                              name="name"
                              id="name"
                              className="block w-full rounded-md border border-gray-300 px-3 py-2 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 focus:outline-none sm:text-sm"
                              value={firstPostContent}
                              onChange={(e) =>
                                handleFirstPostContentChange(e.target.value)
                              }
                              onKeyDown={(e) => {
                                // Prevent Enter from submitting the form
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                }
                              }}
                            />
                          </div>
                        </div>
                      </div>
                      {errorMessage ? (
                        <p
                          className="mt-4 rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700"
                          role="alert"
                          aria-live="assertive"
                        >
                          {errorMessage}
                        </p>
                      ) : null}
                      <div className="mt-3 items-center gap-2 sm:flex">
                        <button
                          className="mt-2 w-full flex-1 rounded-md bg-red-600 p-2.5 text-white ring-red-600 ring-offset-2 outline-none focus:ring-2 disabled:cursor-not-allowed disabled:opacity-50"
                          onClick={(e) => {
                            e.preventDefault();
                            handleCreateThread(
                              threadName,
                              parentCategory,
                              firstPostContent
                            );
                          }}
                          disabled={mutation.isPending}
                        >
                          {mutation.isPending ? 'Luodaan...' : 'Luo'}
                        </button>
                        <button
                          className="mt-2 w-full flex-1 rounded-md border p-2.5 text-gray-800 ring-indigo-600 ring-offset-2 outline-none focus:ring-2"
                          onClick={() => {
                            setThreadName('');
                            setFirstPostContent('');
                            setErrorMessage(null);
                            setShowCreateThreadModal(false);
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </>
  );
};

export { CreateThreadModal };
